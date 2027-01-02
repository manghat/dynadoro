// Dynadoro Edge Worker: HTTP router + WebSocket upgrade handler backed by D1 + Durable Objects.
// Maintains 100% REST backwards compatibility with server/server.mjs while adding hibernating WS sync.
import {
  clearSessionCache,
  forgetSessionCache,
  getSession,
  googleConfig,
  handleGoogleCallback,
  handleGoogleStart,
  handleLogout,
  handleRedeem,
  noteHtml,
  signedIn,
  signedInFromToken,
} from "./auth";
import { clearBillingCache, createBilling, PRICES } from "./billing";
import {
  clientAddress,
  countD1,
  countHere,
  getBearer,
  randomId,
  readJsonBody,
  sha256b64u,
  timingSafeEqual,
  validateBlob,
} from "./crypto";
import { cleanSub, createVapidSigner, type VapidSigner } from "./push-crypto";
import { type Env, fail, HOUR, HttpError, MIN, ROOM_MAX, SESSION_IDLE, VAULT_MAX } from "./types";

export { VaultDO } from "./do/vault";
export { RoomDO } from "./do/room";
export { PushDO } from "./do/push";

const ENDS_MAX = 40;
const AHEAD = 20 * HOUR;
const DATA_MAX = 1200;
const PUSH_BODY_MAX = 6e4;

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, DELETE",
  "cache-control": "no-store",
};

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

let cachedVapid: { key: string; contact: string; signer: VapidSigner } | null = null;

async function getPushSigner(env: Env, publicURL: string): Promise<VapidSigner | null> {
  if (!env.PUSH_KEY) return null;
  const contact = env.PUSH_CONTACT || publicURL;
  if (cachedVapid && cachedVapid.key === env.PUSH_KEY && cachedVapid.contact === contact) {
    return cachedVapid.signer;
  }
  const signer = await createVapidSigner(env.PUSH_KEY, contact);
  cachedVapid = { key: env.PUSH_KEY, contact, signer };
  return signer;
}

function withHeaders(res: Response, extra: Record<string, string>): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(extra)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...SECURITY_HEADERS, ...CORS_HEADERS },
  });
}

function extractWsToken(req: Request): string {
  const bearer = getBearer(req);
  if (bearer) return bearer;
  const proto = req.headers.get("sec-websocket-protocol") || "";
  for (const p of proto.split(",")) {
    const trimmed = p.trim();
    if (trimmed.startsWith("bearer.")) return trimmed.slice(7);
  }
  return "";
}

async function handleWebSocket(req: Request, url: URL, env: Env): Promise<Response> {
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    throw fail(426, "expected websocket");
  }
  const kind = url.searchParams.get("kind") || "vault";

  if (kind === "vault") {
    const token = extractWsToken(req);
    const who = await signedInFromToken(token, env);
    const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(who.accountId));
    const target = new URL("http://do/ws");
    target.searchParams.set("accountId", who.accountId);
    target.searchParams.set("tokenHash", who.tokenHash);
    return stub.fetch(new Request(target.toString(), req));
  }

  if (kind === "rooms" || kind === "views") {
    const id = url.searchParams.get("id") || "";
    if (!/^[\w-]{10,40}$/.test(id)) throw fail(400, "invalid room id");
    const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`${kind}:${id}`));
    const target = new URL("http://do/ws");
    target.searchParams.set("kind", kind);
    return stub.fetch(new Request(target.toString(), req));
  }

  throw fail(400, "invalid websocket kind");
}

async function handleApi(req: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const publicURL = String(env.PUBLIC_URL || url.origin).replace(/\/+$/, "");
  const appURL = String(env.APP_URL || `${publicURL}/app/`);
  const addr = clientAddress(req, env.TRUST_PROXY);
  countHere(`all ${addr}`, 900, 60e3);

  const google = googleConfig(env, publicURL);
  const billing = createBilling(env, publicURL, appURL);

  if (path === "/api/config" && method === "GET") {
    return jsonResponse({
      dynadoro: 1,
      google: Boolean(google),
      ws: true,
      presence: true,
      ...(billing.on ? { billing: { ...PRICES, trial: billing.trialDays } } : {}),
    });
  }

  // ─── Push (PushDO + Alarms) ───
  if (path === "/api/push") {
    const signer = await getPushSigner(env, publicURL);
    if (method === "GET") return jsonResponse({ key: signer ? signer.publicKey : null });
    if (method === "POST") {
      if (!signer) throw fail(501, "this server doesn’t send notifications");
      await countD1(env.DB, `push ${addr}`, 300, 10 * MIN);
      const b = await readJsonBody(req, PUSH_BODY_MAX);
      const timer = b.timer;
      if (typeof timer !== "string" || !/^[\w-]{22,64}$/.test(timer) || !Array.isArray(b.ends) || b.ends.length > ENDS_MAX) {
        throw fail(400, "not a list of times");
      }
      const stub = env.PUSH_DO.get(env.PUSH_DO.idFromName(timer));
      if (!b.ends.length) {
        await stub.fetch("http://do/clear", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ only: typeof b.only === "string" ? b.only : undefined }),
        });
        return jsonResponse({});
      }
      const sub = await cleanSub((b.sub && typeof b.sub === "object" ? b.sub : {}) as Record<string, unknown>, env.PUSH_ALLOW_HOSTS);
      const now = Date.now();
      const bNow = Number(b.now);
      const off = Number.isFinite(bNow) && Math.abs(now - bNow) > 2000 ? now - bNow : 0;
      let last = now - MIN;
      const ends = b.ends.map((entry: unknown) => {
        const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        const at = Math.round(Number(e.at) + off);
        if (!Number.isFinite(at) || at < last || at > now + AHEAD) throw fail(400, "not a list of times");
        if (typeof e.data !== "string" || !/^[\w-]{20,}$/.test(e.data) || e.data.length > DATA_MAX) {
          throw fail(400, "no data");
        }
        last = at;
        return { at, data: e.data };
      });
      await countD1(env.DB, `push ${await sha256b64u(sub.endpoint)}`, 60, 10 * MIN);
      const gen = randomId(12);
      await stub.fetch("http://do/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ gen, sub, ends }),
      });
      return jsonResponse({ gen });
    }
    throw fail(404, "no such thing");
  }

  // ─── Live links & view-only links (RoomDO) ───
  const fresh = /^\/api\/(rooms|views)$/.exec(path);
  if (fresh && method === "POST") {
    const kind = fresh[1] as "rooms" | "views";
    await countD1(env.DB, `new room ${addr}`, 30, 3600e3);
    const data = validateBlob(await readJsonBody(req, ROOM_MAX), ROOM_MAX);
    const link = randomId();
    const owner = randomId(24);
    const ownerHash = await sha256b64u(owner);
    const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`${kind}:${link}`));
    await stub.fetch("http://do/room", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data, ownerHash }),
    });
    return jsonResponse({ id: link, version: 1, owner });
  }

  const r = /^\/api\/(rooms|views)\/([\w-]{10,40})$/.exec(path);
  if (r) {
    const kind = r[1] as "rooms" | "views";
    const link = r[2]!;
    const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`${kind}:${link}`));
    if (method === "GET") {
      const v = url.searchParams.get("v") || "";
      const res = await stub.fetch(`http://do/room${v ? `?v=${encodeURIComponent(v)}` : ""}`);
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
    if (method === "PUT") {
      const b = await readJsonBody(req, ROOM_MAX);
      const data = validateBlob(b, ROOM_MAX);
      const bearer = getBearer(req);
      const bearerHash = bearer ? await sha256b64u(bearer) : "";
      const res = await stub.fetch("http://do/room", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data, version: (Number(b.version) || 0) | 0, kind, bearerHash }),
      });
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
    if (method === "DELETE") {
      const bearer = getBearer(req);
      const bearerHash = bearer ? await sha256b64u(bearer) : "";
      const res = await stub.fetch("http://do/room", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bearerHash }),
      });
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
  }

  // ─── Accounts & Vault (VaultDO) ───
  if (path === "/api/vault") {
    const who = await signedIn(req, env);
    const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(who.accountId));
    if (method === "GET") {
      const v = url.searchParams.get("v") || "";
      if (v) {
        const res = await stub.fetch(`http://do/vault?v=${encodeURIComponent(v)}`);
        const body = (await res.json()) as { version: number; data?: string };
        if (body.version > 0 && body.version === Number(v) && !("data" in body)) {
          return jsonResponse(body);
        }
        await getSession(req, env, who);
        return jsonResponse(body);
      }
      await getSession(req, env, who);
      const res = await stub.fetch("http://do/vault");
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
    if (method === "PUT") {
      const b = await readJsonBody(req, VAULT_MAX);
      const version = (Number(b.version) || 0) | 0;
      if (!version) await getSession(req, env, who);
      if (!(await billing.mayWrite(who.accountId))) throw fail(402, "sync has stopped");
      const data = validateBlob(b, VAULT_MAX);
      const res = await stub.fetch("http://do/vault", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data, version }),
      });
      if (res.status === 404) await getSession(req, env, who);
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
  }

  if (path === "/api/account" && method === "GET") {
    const { account } = await getSession(req, env);
    return jsonResponse({ email: account.email, plan: await billing.plan(account, url.searchParams.has("fresh")) });
  }

  if (path === "/api/account" && method === "DELETE") {
    const { account } = await getSession(req, env);
    await billing.leave(account);
    const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(account.id));
    await stub.fetch("http://do/vault", { method: "DELETE" });
    const sessions = await env.DB.prepare("SELECT token_hash FROM sessions WHERE account_id = ?1")
      .bind(account.id)
      .all<{ token_hash: string }>();
    for (const s of sessions.results) forgetSessionCache(s.token_hash);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE account_id = ?1").bind(account.id),
      env.DB.prepare("DELETE FROM auth_codes WHERE account_id = ?1").bind(account.id),
      env.DB.prepare("DELETE FROM accounts WHERE id = ?1").bind(account.id),
    ]);
    return jsonResponse({});
  }

  if (path === "/api/auth/logout" && method === "POST") {
    return jsonResponse(await handleLogout(req, env));
  }

  // ─── Billing ───
  if (path === "/api/billing/checkout" && method === "POST") {
    const { account } = await getSession(req, env);
    const b = await readJsonBody(req, 1000);
    return jsonResponse(await billing.checkout(account, b.every));
  }
  if (path === "/api/billing/manage" && method === "POST") {
    const { account } = await getSession(req, env);
    return jsonResponse(await billing.manage(account));
  }
  if (path === "/api/billing/hook" && method === "POST") {
    await billing.hook(await readJsonBody(req, 1e6));
    return jsonResponse({}, 202);
  }
  if (path === "/api/billing/done" && method === "GET") {
    return new Response(
      noteHtml("Thank you", "Go back to Dynadoro. Sync carries on by itself, usually within a minute.", appURL),
      { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS, ...CORS_HEADERS } },
    );
  }

  // ─── Google OAuth ───
  if (path === "/api/auth/google" && method === "GET") {
    return withHeaders(await handleGoogleStart(url, env, publicURL), { ...SECURITY_HEADERS, ...CORS_HEADERS });
  }
  if (path === "/api/auth/callback" && method === "GET") {
    return withHeaders(await handleGoogleCallback(url, env, publicURL, appURL), { ...SECURITY_HEADERS, ...CORS_HEADERS });
  }
  if (path === "/api/auth/redeem" && method === "POST") {
    return jsonResponse(await handleRedeem(req, env, addr));
  }

  // ─── One-shot Migration Endpoints (guarded by MIGRATION_SECRET) ───
  if (path === "/api/internal/migrate" && method === "POST") {
    if (!env.MIGRATION_SECRET || !timingSafeEqual(getBearer(req), env.MIGRATION_SECRET)) {
      throw fail(403, "forbidden");
    }
    const b = await readJsonBody(req, VAULT_MAX + 50_000);
    const target = String(b.target || "");
    if (target === "vault") {
      const accountId = String(b.accountId || "");
      const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(accountId));
      const res = await stub.fetch("http://do/migrate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: b.data, version: b.version, usedAt: b.usedAt }),
      });
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
    if (target === "rooms" || target === "views") {
      const id = String(b.id || "");
      const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`${target}:${id}`));
      const res = await stub.fetch("http://do/migrate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: b.data, version: b.version, ownerHash: b.ownerHash ?? null, usedAt: b.usedAt }),
      });
      return withHeaders(res, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    }
    throw fail(400, "unknown migration target");
  }

  if (path === "/api/internal/migrate/verify" && method === "POST") {
    if (!env.MIGRATION_SECRET || !timingSafeEqual(getBearer(req), env.MIGRATION_SECRET)) {
      throw fail(403, "forbidden");
    }
    const b = await readJsonBody(req, 1_000_000);
    const vaultIds = Array.isArray(b.vaultIds) ? b.vaultIds.map((x) => String(x || "")).filter(Boolean) : [];
    const roomIds = Array.isArray(b.roomIds) ? b.roomIds.map((x) => String(x || "")).filter(Boolean) : [];
    const viewIds = Array.isArray(b.viewIds) ? b.viewIds.map((x) => String(x || "")).filter(Boolean) : [];

    const [accountsRes, sessionsRes, plansRes, trialsRes, serverMetaRes] = await env.DB.batch<{ n: number }>([
      env.DB.prepare("SELECT COUNT(*) as n FROM accounts"),
      env.DB.prepare("SELECT COUNT(*) as n FROM sessions"),
      env.DB.prepare("SELECT COUNT(*) as n FROM plans"),
      env.DB.prepare("SELECT COUNT(*) as n FROM trials"),
      env.DB.prepare("SELECT COUNT(*) as n FROM server_meta"),
    ]);

    const d1 = {
      accounts: Number(accountsRes?.results?.[0]?.n ?? 0),
      sessions: Number(sessionsRes?.results?.[0]?.n ?? 0),
      plans: Number(plansRes?.results?.[0]?.n ?? 0),
      trials: Number(trialsRes?.results?.[0]?.n ?? 0),
      server_meta: Number(serverMetaRes?.results?.[0]?.n ?? 0),
    };

    // What each copy holds, as its version and a fingerprint, for the script to compare with the original.
    const marks: Record<string, string> = {};
    let vaultsFound = 0;
    const missingVaults: string[] = [];
    for (const accountId of vaultIds) {
      const stub = env.VAULT_DO.get(env.VAULT_DO.idFromName(accountId));
      const res = await stub.fetch("http://do/stats");
      const out = (await res.json()) as { version?: number; mark?: string };
      marks[`vaults:${accountId}`] = `${out.version}:${out.mark}`;
      if (out.mark) vaultsFound++;
      else missingVaults.push(accountId);
    }

    let roomsFound = 0;
    const missingRooms: string[] = [];
    for (const id of roomIds) {
      const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`rooms:${id}`));
      const res = await stub.fetch("http://do/stats");
      const out = (await res.json()) as { version?: number; mark?: string };
      marks[`rooms:${id}`] = `${out.version}:${out.mark}`;
      if ((out.version ?? 0) > 0) roomsFound++;
      else missingRooms.push(id);
    }

    let viewsFound = 0;
    const missingViews: string[] = [];
    for (const id of viewIds) {
      const stub = env.ROOM_DO.get(env.ROOM_DO.idFromName(`views:${id}`));
      const res = await stub.fetch("http://do/stats");
      const out = (await res.json()) as { version?: number; mark?: string };
      marks[`views:${id}`] = `${out.version}:${out.mark}`;
      if ((out.version ?? 0) > 0) viewsFound++;
      else missingViews.push(id);
    }

    return jsonResponse({
      d1,
      dos: {
        marks,
        vaultsFound,
        roomsFound,
        viewsFound,
        missingVaults,
        missingRooms,
        missingViews,
      },
    });
  }

  throw fail(404, "no such thing");
}

export function resetCachesForTest(): void {
  clearSessionCache();
  clearBillingCache();
  cachedVapid = null;
}

const worker: ExportedHandler<Env> = {
  // Once a day (wrangler.jsonc, "triggers"): what the privacy page says we only keep for a while. Links expire by themselves.
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?1").bind(now),
      env.DB.prepare("DELETE FROM trials WHERE expires_at < ?1").bind(now),
      env.DB.prepare("DELETE FROM auth_codes WHERE until < ?1").bind(now),
      env.DB.prepare("DELETE FROM sessions WHERE seen_at < ?1").bind(now - SESSION_IDLE),
    ]);
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/ws") {
        return await handleWebSocket(req, url, env);
      }
      if (url.pathname.startsWith("/api/")) {
        if (req.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...CORS_HEADERS } });
        }
        return await handleApi(req, url, env);
      }
      return jsonResponse({ error: "no such thing" }, 404);
    } catch (e) {
      if (e instanceof HttpError) {
        return jsonResponse({ error: e.message }, e.status);
      }
      console.error(e);
      return jsonResponse({ error: "something went wrong" }, 500);
    }
  },
};

export default worker;
