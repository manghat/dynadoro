// Google OAuth and session management backed by Cloudflare D1.
import {
  b64uDecode,
  b64uEncode,
  countD1,
  getBearer,
  hmacSha256b64u,
  randomId,
  readJsonBody,
  sha256b64u,
  timingSafeEqual,
  utf8Decode,
  utf8Encode,
} from "./crypto";
import { DAY, type AccountRow, type Env, fail, SESSION_IDLE, SESSION_KNOWN } from "./types";

export interface GoogleConfig {
  id: string;
  secret: string;
  auth: string;
  token: string;
  redirect: string;
}

export function googleConfig(env: Env, publicURL: string): GoogleConfig | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return {
    id: env.GOOGLE_CLIENT_ID,
    secret: env.GOOGLE_CLIENT_SECRET,
    auth: env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth",
    token: env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token",
    redirect: `${publicURL}/api/auth/callback`,
  };
}

const knownSessions = new Map<string, { accountId: string; seenAt: number; until: number }>();

export function clearSessionCache(): void {
  knownSessions.clear();
}

export function forgetSessionCache(tokenHash: string): void {
  knownSessions.delete(tokenHash);
}

export async function getSigningSecret(env: Env): Promise<string> {
  if (env.SECRET) return env.SECRET;
  const existing = await env.DB.prepare("SELECT value FROM server_meta WHERE key = 'secret'").first<{ value: string }>();
  if (existing) return existing.value;
  const fresh = randomId(32);
  await env.DB.prepare("INSERT OR IGNORE INTO server_meta (key, value) VALUES ('secret', ?1)").bind(fresh).run();
  const row = await env.DB.prepare("SELECT value FROM server_meta WHERE key = 'secret'").first<{ value: string }>();
  return row ? row.value : fresh;
}

export async function signedInFromToken(token: string, env: Env): Promise<{ accountId: string; tokenHash: string }> {
  if (!token || !/^[\w-]+$/.test(token)) throw fail(401, "signed out");
  const tokenHash = await sha256b64u(token);
  const now = Date.now();
  const had = knownSessions.get(tokenHash);
  if (had && now < had.until) return { accountId: had.accountId, tokenHash };
  knownSessions.delete(tokenHash);

  const row = await env.DB.prepare("SELECT account_id, seen_at FROM sessions WHERE token_hash = ?1")
    .bind(tokenHash)
    .first<{ account_id: string; seen_at: number }>();
  if (!row || now - row.seen_at > SESSION_IDLE) throw fail(401, "signed out");

  let seenAt = row.seen_at;
  if (now - seenAt > DAY) {
    seenAt = now;
    await env.DB.prepare("UPDATE sessions SET seen_at = ?1 WHERE token_hash = ?2").bind(seenAt, tokenHash).run();
  }
  if (knownSessions.size >= 1e4) knownSessions.clear();
  knownSessions.set(tokenHash, { accountId: row.account_id, seenAt, until: now + SESSION_KNOWN });
  return { accountId: row.account_id, tokenHash };
}

export async function signedIn(req: Request, env: Env): Promise<{ accountId: string; tokenHash: string }> {
  return signedInFromToken(getBearer(req), env);
}

export async function getSession(
  req: Request,
  env: Env,
  who?: { accountId: string; tokenHash: string },
): Promise<{ account: AccountRow; tokenHash: string }> {
  const w = who ?? (await signedIn(req, env));
  const account = await env.DB.prepare("SELECT id, identity, email, created_at FROM accounts WHERE id = ?1")
    .bind(w.accountId)
    .first<AccountRow>();
  if (!account) throw fail(401, "signed out");
  return { account, tokenHash: w.tokenHash };
}

export function noteHtml(title: string, text: string, appURL: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} · Dynadoro</title><body style="font:16px system-ui;margin:15vh auto;max-width:24em;padding:0 1em;text-align:center"><h1 style="font-size:1.3em">${title}</h1><p>${text}</p><p><a href="${appURL}">Open Dynadoro in the browser</a></p>`;
}

export async function handleGoogleStart(url: URL, env: Env, publicURL: string): Promise<Response> {
  const google = googleConfig(env, publicURL);
  if (!google) throw fail(501, "this server has no Google sign-in set up");
  const flow = url.searchParams.get("flow") === "app" ? "app" : "web";
  const challenge = url.searchParams.get("challenge") || "";
  if (!/^[\w-]{43}$/.test(challenge)) throw fail(400, "no challenge");

  const secret = await getSigningSecret(env);
  const payload = b64uEncode(utf8Encode(JSON.stringify({ flow, challenge, until: Date.now() + 10 * 60e3 })));
  const mac = await hmacSha256b64u(secret, payload);
  const to = new URL(google.auth);
  to.search = new URLSearchParams({
    client_id: google.id,
    redirect_uri: google.redirect,
    response_type: "code",
    scope: "openid email",
    state: `${payload}.${mac}`,
    prompt: "select_account",
  }).toString();
  return new Response(null, { status: 302, headers: { location: to.href } });
}

export async function handleGoogleCallback(url: URL, env: Env, publicURL: string, appURL: string): Promise<Response> {
  const google = googleConfig(env, publicURL);
  if (!google) throw fail(501, "this server has no Google sign-in set up");
  const [payload, mac] = String(url.searchParams.get("state") || "").split(".");
  const secret = await getSigningSecret(env);
  if (!payload || !mac || !timingSafeEqual(await hmacSha256b64u(secret, payload), mac)) {
    throw fail(400, "that sign-in link is not valid");
  }
  const state = JSON.parse(utf8Decode(b64uDecode(payload))) as { flow: string; challenge: string; until: number };
  if (Date.now() > state.until) throw fail(400, "that sign-in took too long, try again");

  const code = url.searchParams.get("code");
  if (!code) return new Response(null, { status: 302, headers: { location: appURL } });

  const res = await fetch(google.token, {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: google.id,
      client_secret: google.secret,
      redirect_uri: google.redirect,
      grant_type: "authorization_code",
    }),
  });
  const tok = (await res.json().catch(() => ({}))) as { id_token?: string };
  const claims = tok.id_token
    ? (JSON.parse(utf8Decode(b64uDecode(tok.id_token.split(".")[1] || ""))) as {
        aud?: string;
        iss?: string;
        exp?: number;
        sub?: string;
        email?: string;
      })
    : null;
  if (
    !res.ok ||
    !claims ||
    claims.aud !== google.id ||
    !/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss || "") ||
    (claims.exp || 0) * 1000 < Date.now() ||
    !claims.sub
  ) {
    throw fail(502, "Google didn’t confirm that sign-in");
  }

  const identity = await sha256b64u(`google:${claims.sub}`);
  const most = Number(env.ACCOUNTS_MAX) || 0;
  let account = await env.DB.prepare("SELECT id, identity, email, created_at FROM accounts WHERE identity = ?1")
    .bind(identity)
    .first<AccountRow>();

  if (!account) {
    if (most > 0) {
      const cnt = await env.DB.prepare("SELECT COUNT(*) as n FROM accounts").first<{ n: number }>();
      if ((cnt?.n ?? 0) >= most) {
        return new Response(
          noteHtml(
            "Sync is full for now",
            "We’re letting people in a few at a time. Everything else in Dynadoro works without it, and your pages are on your device as before.",
            appURL,
          ),
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
    }
    const freshId = randomId();
    const createdAt = Date.now();
    const email = claims.email || "";
    await env.DB.prepare(
      "INSERT OR IGNORE INTO accounts (id, identity, email, created_at) VALUES (?1, ?2, ?3, ?4)",
    )
      .bind(freshId, identity, email, createdAt)
      .run();
    account = await env.DB.prepare("SELECT id, identity, email, created_at FROM accounts WHERE identity = ?1")
      .bind(identity)
      .first<AccountRow>();
    if (!account) throw fail(500, "failed to create account");
  } else if (claims.email && claims.email !== account.email) {
    await env.DB.prepare("UPDATE accounts SET email = ?1 WHERE id = ?2").bind(claims.email, account.id).run();
    account = { ...account, email: claims.email };
  }

  const once = randomId(24);
  const codeHash = await sha256b64u(once);
  await env.DB.prepare("INSERT INTO auth_codes (code_hash, account_id, challenge, until) VALUES (?1, ?2, ?3, ?4)")
    .bind(codeHash, account.id, state.challenge, Date.now() + 5 * 60e3)
    .run();

  if (state.flow === "web") {
    return new Response(null, { status: 302, headers: { location: `${appURL}#auth=${once}` } });
  }
  const back = `dynadoro://open?p=A${once}`;
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Dynadoro</title><body style="font:16px system-ui;margin:15vh auto;max-width:24em;text-align:center"><p>You’re signed in.</p><p><a href="${back}">Return to Dynadoro</a></p><script>location.href=${JSON.stringify(back)}</script>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
}

export async function handleRedeem(req: Request, env: Env, addr: string): Promise<Record<string, unknown>> {
  await countD1(env.DB, `redeem ${addr}`, 30, 60e3);
  const b = await readJsonBody(req, 2000);
  const codeHash = await sha256b64u(String(b.code || ""));
  const c = await env.DB.prepare(
    "DELETE FROM auth_codes WHERE code_hash = ?1 RETURNING account_id, challenge, until",
  )
    .bind(codeHash)
    .first<{ account_id: string; challenge: string; until: number }>();
  if (!c || Date.now() > c.until || !timingSafeEqual(await sha256b64u(String(b.verifier || "")), c.challenge)) {
    throw fail(400, "that sign-in has expired, try again");
  }
  const account = await env.DB.prepare("SELECT id, identity, email, created_at FROM accounts WHERE id = ?1")
    .bind(c.account_id)
    .first<AccountRow>();
  if (!account) throw fail(401, "signed out");

  const token = randomId(32);
  const tokenHash = await sha256b64u(token);
  await env.DB.prepare("INSERT INTO sessions (token_hash, account_id, seen_at) VALUES (?1, ?2, ?3)")
    .bind(tokenHash, account.id, Date.now())
    .run();

  const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(account.id));
  const existsRes = await stub.fetch("http://do/exists");
  const { exists } = (await existsRes.json()) as { exists: boolean };

  return { token, account: account.id, email: account.email, hasData: exists };
}

export async function handleLogout(req: Request, env: Env): Promise<Record<string, unknown>> {
  const { account, tokenHash } = await getSession(req, env);
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(tokenHash).run();
  knownSessions.delete(tokenHash);
  const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(account.id));
  await stub.fetch("http://do/revoke", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tokenHash }),
  });
  return {};
}
