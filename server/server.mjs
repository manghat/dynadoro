// The Dynadoro sync server (docs/SYNC.md, server/README.md). Plain Node, no dependencies, data in a folder.
// It stores blobs it can't read: the apps encrypt before sending. It knows who signed in (Google's id and email),
// when things changed and how big they are.
import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile, readdir } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPush } from './push.mjs';
import { createBilling, PRICES } from './billing.mjs';

const DAY = 864e5, ROOM_IDLE = 30 * DAY, SESSION_IDLE = 90 * DAY, SESSION_KNOWN = 60e3;
const ROOM_MAX = 4e5, VAULT_MAX = 4e6; // under Vercel's 4.5 MB request limit
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.m4a': 'audio/mp4', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const id = (n = 16) => randomBytes(n).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('base64url');
const equal = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const isLink = (kind) => kind === 'rooms' || kind === 'views'; // live links, and view-only ones
const fail = (status, message) => Object.assign(new Error(message), { status });

// One file per record. Writes are temp + rename; `lock` makes read-check-write one step (one server process).
function fileStore(dir) {
  const file = (kind, key) => join(dir, kind, `${key}.json`);
  const locks = new Map();
  return {
    async get(kind, key) { try { return JSON.parse(await readFile(file(kind, key), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    async put(kind, key, value) {
      await mkdir(join(dir, kind), { recursive: true, mode: 0o700 });
      const tmp = `${file(kind, key)}.${id(6)}`;
      await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
      await rename(tmp, file(kind, key));
    },
    del: (kind, key) => rm(file(kind, key), { force: true }),
    async list(kind) { try { return (await readdir(join(dir, kind))).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)); } catch (e) { return []; } },
    lock(key, fn) {
      const next = (locks.get(key) || Promise.resolve()).then(fn, fn);
      const done = next.catch(() => {}).then(() => { if (locks.get(key) === done) locks.delete(key); });
      locks.set(key, done);
      return next;
    },
  };
}

export async function createApp(options = {}) {
  const env = { ...process.env, ...options };
  const dir = resolve(env.DATA_DIR || './data');
  const web = resolve(env.WEB_DIR || fileURLToPath(new URL('../web', import.meta.url)));
  const publicURL = String(env.PUBLIC_URL || `http://localhost:${env.PORT || 4400}`).replace(/\/+$/, '');
  const appURL = String(env.APP_URL || `${publicURL}/app/`);
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {
    id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET,
    auth: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    token: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    redirect: `${publicURL}/api/auth/callback`,
  } : null;
  const store = options.store || fileStore(dir);
  if (!options.store) await mkdir(dir, { recursive: true, mode: 0o700 });
  // Made once, even when several instances start together.
  const secret = env.SECRET || (await store.lock('server/secret', async () => {
    let s = await store.get('server', 'secret');
    if (!s) await store.put('server', 'secret', (s = id(32)));
    return s;
  }));
  const sign = (s) => createHmac('sha256', secret).update(s).digest('base64url');

  // ─── Limits ───
  const hits = new Map();
  const address = (req) => (env.TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
  const limit = (req, bucket, max, per) => count(`${bucket} ${address(req)}`, max, per);
  // Counted in this process only. Enough to stop a runaway client, and free, so every request can have it.
  function countHere(key, max, per) {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || now > h.until) { if (hits.size >= 5e4) hits.clear(); hits.set(key, (h = { n: 0, until: now + per })); }
    if (++h.n > max) throw fail(429, 'too many requests, try again shortly');
  }
  // Counted across instances where the store can: for the few things worth guarding exactly.
  async function count(key, max, per) {
    if (!store.hit) return countHere(key, max, per);
    if ((await store.hit(sha(key), per)) > max) throw fail(429, 'too many requests, try again shortly');
  }
  async function body(req, max) {
    // Some hosts (Vercel's Node functions) have read the body already.
    let read;
    try { read = req.body; } catch (e) { throw fail(400, 'not JSON'); }
    if (read !== undefined) {
      const text = Buffer.isBuffer(read) ? read.toString() : typeof read === 'string' ? read : JSON.stringify(read);
      if (text.length > max + 1000) throw fail(413, 'too big');
      try { return JSON.parse(text || '{}'); } catch (e) { throw fail(400, 'not JSON'); }
    }
    const chunks = []; let n = 0;
    // Too much is read to its end, within reason, and dropped: stopping halfway cuts the connection, and whoever sent it
    // takes that for being offline.
    for await (const c of req) { n += c.length; if (n <= max + 1000) chunks.push(c); else if (n > max * 4) break; }
    if (n > max + 1000) throw fail(413, 'too big');
    try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch (e) { throw fail(400, 'not JSON'); }
  }
  const blob = (b, max) => { if (typeof b.data !== 'string' || !/^[\w-]{20,}$/.test(b.data)) throw fail(400, 'no data'); if (b.data.length > max) throw fail(413, 'too big'); return b.data; };
  const bearer = (req) => (/^Bearer ([\w-]+)$/.exec(req.headers.authorization || '') || [])[1] || '';

  const billing = createBilling({ store, env, publicURL, appURL, fail, count });
  const most = +env.ACCOUNTS_MAX || 0; // new accounts stop here (0: no limit); everyone who has one carries on
  const push = createPush({ store, env, contact: publicURL, queue: options.queue, limit, count, body });
  await push.start();

  // A session looked up in the last minute isn't looked up again. So after signing out, its token can go on working
  // for up to a minute on another instance. A deleted account ends at once everywhere: its vault is gone (see below).
  const known = new Map();
  async function signedIn(req) {
    const token = bearer(req), key = token && sha(token), now = Date.now();
    const had = key && known.get(key);
    if (had && now < had.until) return { s: had.s, key };
    known.delete(key);
    let s = key && (await store.get('sessions', key));
    if (!s || now - s.seen > SESSION_IDLE) throw fail(401, 'signed out');
    if (now - s.seen > DAY) await store.put('sessions', key, (s = { ...s, seen: now }), SESSION_IDLE);
    if (known.size >= 1e4) known.clear();
    known.set(key, { s, until: now + SESSION_KNOWN });
    return { s, key };
  }
  async function session(req, who) {
    const { s, key } = who || (await signedIn(req));
    const account = await store.get('accounts', s.account);
    if (!account) throw fail(401, 'signed out');
    return { account, key };
  }

  // Nearly every request is a device asking "anything since version v?" and the answer is no. Where the store can
  // look without reading the whole blob, answer from that. Anything else (new, missing, due its daily touch) takes
  // the full path.
  async function unchanged(kind, key, url) {
    const v = +url.searchParams.get('v');
    const p = v > 0 && store.peek ? await store.peek(kind, key) : null;
    return !!p && p.version === v && (!isLink(kind) || Date.now() - p.used <= DAY);
  }

  // Compare-and-swap on a versioned blob: the write lands only if it was made against the current version.
  // `data` has only base64url characters (see `blob`), so a store may put it in a record as it is.
  async function swap(kind, key, data, version) {
    const r = store.swap ? await store.swap(kind, key, data, version, isLink(kind) ? ROOM_IDLE : 0, kind === 'vaults') : undefined;
    if (r === undefined) return lockedSwap(kind, key, data, version);
    if (!r) throw fail(404, 'gone');
    return { code: r.ok ? 200 : 409, out: { version: r.version } };
  }
  const lockedSwap = (kind, key, data, version) => store.lock(`${kind}/${key}`, async () => {
    const cur = await store.get(kind, key);
    if (!cur && (version || isLink(kind))) throw fail(404, 'gone');
    if ((cur ? cur.version : 0) !== version) return { code: 409, out: { version: cur.version } };
    await store.put(kind, key, { ...cur, data, version: version + 1, used: Date.now() }, isLink(kind) ? ROOM_IDLE : 0);
    return { code: 200, out: { version: version + 1 } };
  });

  // Reading what's synced never needs a plan; sending changes does.
  async function paidFor(account) { if (!(await billing.mayWrite(account))) throw fail(402, 'sync has stopped'); }
  const note = (title, text) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} · Dynadoro</title><body style="font:16px system-ui;margin:15vh auto;max-width:24em;padding:0 1em;text-align:center"><h1 style="font-size:1.3em">${title}</h1><p>${text}</p><p><a href="${appURL}">Open Dynadoro in the browser</a></p>`;

  async function api(req, url) {
    const path = url.pathname, m = req.method;
    countHere(`all ${address(req)}`, 900, 60e3);

    if (path === '/api/config' && m === 'GET') return { out: { dynadoro: 1, google: !!google, ...(billing.on ? { billing: { ...PRICES, trial: billing.trialDays } } : {}) } };

    if (path === '/api/push') return push.api(req, m); // rings for a closed app (push.mjs)

    // ─── Live links, and view-only ones ───
    // Anyone with a live link's id may write to it. A view-only link (docs/SYNC.md) is the same record under a kind of
    // its own, so its id means nothing at /api/rooms, and writing takes the owner's secret, which isn't in the link.
    const fresh = /^\/api\/(rooms|views)$/.exec(path);
    if (fresh && m === 'POST') {
      await limit(req, 'new room', 30, 3600e3);
      const data = blob(await body(req, ROOM_MAX), ROOM_MAX), link = id(), owner = id(24);
      await store.put(fresh[1], link, { data, version: 1, owner: sha(owner), used: Date.now() }, ROOM_IDLE);
      return { out: { id: link, version: 1, owner } };
    }
    const r = /^\/api\/(rooms|views)\/([\w-]{10,40})$/.exec(path);
    if (r) {
      const [, kind, link] = r, gone = (x) => !x || Date.now() - x.used > ROOM_IDLE;
      const owns = (x) => { if (!x.owner || !equal(sha(bearer(req)), x.owner)) throw fail(403, m === 'PUT' ? 'this link is view only' : 'only the person who made the link can end it'); };
      if (m === 'GET' && (await unchanged(kind, link, url))) return { out: { version: +url.searchParams.get('v') } };
      const write = async () => { const b = await body(req, ROOM_MAX); return swap(kind, link, blob(b, ROOM_MAX), b.version | 0); };
      if (m === 'PUT' && kind === 'rooms' && store.swap) return write(); // it finds out for itself whether the link is still there
      // A record's owner never changes, so it can be checked before the write rather than in one step with it.
      const tail = m === 'PUT' && store.peek ? await store.peek(kind, link) : null;
      const room = tail || (await store.get(kind, link));
      if (gone(room)) throw fail(404, 'gone');
      if (m === 'GET') {
        if (Date.now() - room.used > DAY && !(store.touch && (await store.touch(kind, link, ROOM_IDLE)))) await store.lock(`${kind}/${link}`, async () => { const c = await store.get(kind, link); if (c) await store.put(kind, link, { ...c, used: Date.now() }, ROOM_IDLE); });
        return { out: +url.searchParams.get('v') === room.version ? { version: room.version } : { version: room.version, data: room.data } };
      }
      if (m === 'PUT') { if (kind === 'views') owns(room); return write(); }
      if (m === 'DELETE') {
        owns(room);
        await store.lock(`${kind}/${link}`, () => store.del(kind, link));
        return { out: {} };
      }
    }

    // ─── Accounts ───
    if (path === '/api/vault') {
      const who = await signedIn(req);
      // Deleting an account deletes its vault first, so a vault that's there answers for the account too.
      if (m === 'GET' && (await unchanged('vaults', who.s.account, url))) return { out: { version: +url.searchParams.get('v') } };
      // The same goes for replacing a vault. A first write (version 0) checks the account like everything else.
      if (m === 'PUT' && store.swap) {
        const b = await body(req, VAULT_MAX);
        if (!(b.version | 0)) await session(req, who);
        await paidFor(who.s.account);
        try { return await swap('vaults', who.s.account, blob(b, VAULT_MAX), b.version | 0); }
        catch (e) { if (e.status === 404) await session(req, who); throw e; }
      }
      const { account } = await session(req, who);
      if (m === 'GET') {
        const v = await store.get('vaults', account.id);
        if (!v) return { out: { version: 0 } };
        return { out: +url.searchParams.get('v') === v.version ? { version: v.version } : { version: v.version, data: v.data } };
      }
      if (m === 'PUT') { const b = await body(req, VAULT_MAX); await paidFor(account.id); return swap('vaults', account.id, blob(b, VAULT_MAX), b.version | 0); }
    }
    if (path === '/api/account' && m === 'GET') {
      const { account } = await session(req);
      return { out: { email: account.email, plan: await billing.plan(account, url.searchParams.has('fresh')) } };
    }
    if (path === '/api/account' && m === 'DELETE') {
      const { account } = await session(req);
      await billing.leave(account); // cancels the subscription; if that can't be done, nothing is deleted
      await store.del('vaults', account.id);
      await store.del('identities', account.identity);
      await store.del('accounts', account.id);
      for (const key of await store.list('sessions')) { const s = await store.get('sessions', key); if (s && s.account === account.id) await store.del('sessions', key); }
      return { out: {} };
    }
    if (path === '/api/auth/logout' && m === 'POST') {
      const { key } = await session(req);
      await store.del('sessions', key); known.delete(key);
      return { out: {} };
    }

    // ─── Paying (billing.mjs) ───
    if (path === '/api/billing/checkout' && m === 'POST') { const { account } = await session(req); return { out: await billing.checkout(account, (await body(req, 1000)).every) }; }
    if (path === '/api/billing/manage' && m === 'POST') { const { account } = await session(req); return { out: await billing.manage(account) }; }
    if (path === '/api/billing/hook' && m === 'POST') { await billing.hook(await body(req, 1e6)); return { code: 202, out: {} }; }
    if (path === '/api/billing/done' && m === 'GET') return { html: note('Thank you', 'Go back to Dynadoro. Sync carries on by itself, usually within a minute.') };

    // Sign-in: the app sends a challenge (the hash of a secret it keeps), Google says who you are, and the app
    // swaps the one-time code plus the secret for a session. A stolen code is useless without the secret.
    if (path === '/api/auth/google' && m === 'GET') {
      if (!google) throw fail(501, 'this server has no Google sign-in set up');
      const flow = url.searchParams.get('flow') === 'app' ? 'app' : 'web', challenge = url.searchParams.get('challenge') || '';
      if (!/^[\w-]{43}$/.test(challenge)) throw fail(400, 'no challenge');
      const payload = Buffer.from(JSON.stringify({ flow, challenge, until: Date.now() + 10 * 60e3 })).toString('base64url');
      const to = new URL(google.auth);
      to.search = new URLSearchParams({ client_id: google.id, redirect_uri: google.redirect, response_type: 'code', scope: 'openid email', state: `${payload}.${sign(payload)}`, prompt: 'select_account' });
      return { code: 302, headers: { location: to.href } };
    }
    if (path === '/api/auth/callback' && m === 'GET') {
      if (!google) throw fail(501, 'this server has no Google sign-in set up');
      const [payload, mac] = String(url.searchParams.get('state') || '').split('.');
      if (!payload || !mac || !equal(sign(payload), mac)) throw fail(400, 'that sign-in link is not valid');
      const state = JSON.parse(Buffer.from(payload, 'base64url'));
      if (Date.now() > state.until) throw fail(400, 'that sign-in took too long, try again');
      const code = url.searchParams.get('code');
      if (!code) return { code: 302, headers: { location: appURL } }; // cancelled at Google
      const res = await fetch(google.token, { method: 'POST', body: new URLSearchParams({ code, client_id: google.id, client_secret: google.secret, redirect_uri: google.redirect, grant_type: 'authorization_code' }) });
      const tok = await res.json().catch(() => ({}));
      // The ID token comes straight from Google over TLS, so its claims are checked, not its signature.
      const claims = tok.id_token ? JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url')) : null;
      if (!res.ok || !claims || claims.aud !== google.id || !/^(https:\/\/)?accounts\.google\.com$/.test(claims.iss) || claims.exp * 1000 < Date.now() || !claims.sub) throw fail(502, 'Google didn’t confirm that sign-in');
      const identity = sha(`google:${claims.sub}`);
      const account = await store.lock(`identities/${identity}`, async () => {
        const known = await store.get('identities', identity), had = known && (await store.get('accounts', known.account));
        if (!had && most && (await store.list('accounts')).length >= most) return null;
        const a = had || { id: id(), identity, created: Date.now() };
        a.email = claims.email || a.email || '';
        await store.put('accounts', a.id, a);
        await store.put('identities', identity, { account: a.id });
        return a;
      });
      if (!account) return { html: note('Sync is full for now', 'We’re letting people in a few at a time. Everything else in Dynadoro works without it, and your pages are on your device as before.') };
      const once = id(24);
      await store.put('codes', sha(once), { account: account.id, challenge: state.challenge, until: Date.now() + 5 * 60e3 }, 5 * 60e3);
      if (state.flow === 'web') return { code: 302, headers: { location: `${appURL}#auth=${once}` } };
      const back = `dynadoro://open?p=A${once}`;
      return { html: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Dynadoro</title><body style="font:16px system-ui;margin:15vh auto;max-width:24em;text-align:center"><p>You’re signed in.</p><p><a href="${back}">Return to Dynadoro</a></p><script>location.href=${JSON.stringify(back)}</script>` };
    }
    if (path === '/api/auth/redeem' && m === 'POST') {
      await limit(req, 'redeem', 30, 60e3);
      const b = await body(req, 2000), key = sha(String(b.code || ''));
      const c = await store.lock(`codes/${key}`, async () => { const x = await store.get('codes', key); if (x) await store.del('codes', key); return x; });
      if (!c || Date.now() > c.until || !equal(sha(String(b.verifier || '')), c.challenge)) throw fail(400, 'that sign-in has expired, try again');
      const account = await store.get('accounts', c.account), token = id(32);
      await store.put('sessions', sha(token), { account: account.id, seen: Date.now() }, SESSION_IDLE);
      return { out: { token, account: account.id, email: account.email, hasData: !!(await store.get('vaults', account.id)) } };
    }
    throw fail(404, 'no such thing');
  }

  // The web app itself, so one process is the whole self-hosted service.
  async function files(url) {
    if (url.pathname === '/' || url.pathname === '/app') return { code: 302, headers: { location: '/app/' } };
    if (!url.pathname.startsWith('/app/')) throw fail(404, 'no such thing');
    let rel; try { rel = normalize(decodeURIComponent(url.pathname.slice(5)) || 'index.html'); } catch (e) { throw fail(400, 'bad address'); }
    const path = join(web, rel);
    if (!path.startsWith(web + sep)) throw fail(404, 'no such thing');
    try { return { raw: await readFile(path), type: TYPES[extname(path)] || 'application/octet-stream' }; } catch (e) { throw fail(404, 'no such thing'); }
  }

  async function handler(req, res) {
    const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    let out, url;
    try {
      url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) {
        // No cookies anywhere (sessions are a header the app adds), so any origin may ask: the Mac app has none.
        Object.assign(headers, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'cache-control': 'no-store' });
        out = req.method === 'OPTIONS' ? { code: 204 } : await api(req, url);
      } else out = await files(url);
    } catch (e) {
      if (!e.status) console.error(e);
      out = { code: e.status || 500, out: { error: e.status ? e.message : 'something went wrong' } };
    }
    if (out.raw) { headers['content-type'] = out.type; headers['cache-control'] = 'no-cache'; }
    else if (out.html) headers['content-type'] = 'text/html; charset=utf-8';
    else if (out.out) headers['content-type'] = 'application/json';
    res.writeHead(out.code || 200, { ...headers, ...out.headers });
    res.end(out.raw || out.html || (out.out ? JSON.stringify(out.out) : ''));
  }

  async function sweep() {
    const now = Date.now();
    for (const [kind, old] of [['rooms', (x) => now - x.used > ROOM_IDLE], ['views', (x) => now - x.used > ROOM_IDLE], ['sessions', (x) => now - x.seen > SESSION_IDLE], ['codes', (x) => now > x.until]]) {
      for (const key of await store.list(kind)) { const x = await store.get(kind, key); if (x && old(x)) await store.del(kind, key); }
    }
  }
  return { handler, sweep, google: !!google, push, publicURL };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  const port = +process.env.PORT || 4400;
  createServer(app.handler).listen(port, () => console.log(`Dynadoro on ${app.publicURL} (Google sign-in ${app.google ? 'on' : 'off'}, push ${app.push.on ? 'on' : 'off'})`));
  app.sweep(); setInterval(() => app.sweep().catch(console.error), DAY).unref();
}
