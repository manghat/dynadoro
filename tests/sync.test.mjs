// Merging, live links and account sync: two simulated devices against the real server. `node --test tests/sync.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createApp } from '../server/server.mjs';
import { redisStore } from '../server/redis.mjs';

const require = createRequire(import.meta.url);
const M = require('../web/sync/merge.js');
const C = require('../web/sync/client.js');

const L = (...x) => x.join('\n');

test('merge: changes to different lines both land, including neighbours', () => {
  assert.equal(M.mergeText(L('a - 1', 'b - 2'), L('a - 3', 'b - 2'), L('a - 1', 'b - 5')), L('a - 3', 'b - 5'));
});
test('merge: a tick and a new line under it don’t duplicate the line', () => {
  assert.equal(M.mergeText(L('Write - 20'), L('✓ Write - 20'), L('Write - 20', 'Email - 10')), L('✓ Write - 20', 'Email - 10'));
});
test('merge: a tick and a new estimate join on one line', () => {
  assert.equal(M.mergeText('Write - 20', '✓ Write - 20', 'Write - 30'), '✓ Write - 30');
});
test('merge: the same line reworded twice keeps both', () => {
  assert.equal(M.mergeText('Write - 20', 'Write - 25', 'Write - 30'), L('Write - 25', 'Write - 30'));
});
test('merge: the same change arriving twice counts once', () => {
  assert.equal(M.mergeText('a', L('a', 'b'), L('a', 'b')), L('a', 'b'));
  assert.equal(M.mergeText('a', L('a', 'b', 'c'), L('a', 'b')), L('a', 'b', 'c'));
});
test('merge: an item changed on one side and its subline on the other', () => {
  assert.equal(M.mergeText(L('A - 5', '  //> a', 'B - 5'), L('✓ A - 5', '  //> a', 'B - 5'), L('A - 5', '  //> a, and b', '  //> c', 'B - 5')), L('✓ A - 5', '  //> a, and b', '  //> c', 'B - 5'));
});
test('merge: a deleted line stays deleted unless the other side changed it', () => {
  assert.equal(M.mergeText(L('a', 'b', 'c'), L('a', 'c'), L('a', 'b', 'c', 'd')), L('a', 'c', 'd'));
  assert.equal(M.mergeText(L('a', 'write - 1', 'c'), L('a', 'c'), L('a', 'write - 2', 'c')), L('a', 'write - 2', 'c'));
});
test('merge: blank lines and indentation survive', () => {
  assert.equal(M.mergeText(L('A', '  b', '', '? finish'), L('A', '  b', '  c', '', '? finish'), L('A', '  b', '', '? finish', '? left')), L('A', '  b', '  c', '', '? finish', '? left'));
});
test('merge: nothing either side added is ever lost (random edits)', () => {
  let seed = 7; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 400; round++) {
    const base = Array.from({ length: rnd(8) }, (_, i) => `step ${i} - ${1 + rnd(3)}`);
    const edit = (tag) => { const x = [...base]; for (let k = rnd(4); k >= 0; k--) { const at = rnd(x.length + 1), how = rnd(3); if (how === 0) x.splice(at, 0, `${tag} new ${round}-${k}`); else if (how === 1 && at < x.length) x.splice(at, 1); else if (at < x.length) x[at] = `✓ ${x[at].replace(/^✓ /, '')}`; } return x; };
    const a = edit('mine'), b = edit('theirs'), out = M.mergeText(base.join('\n'), a.join('\n'), b.join('\n')).split('\n');
    for (const line of [...a, ...b].filter((l) => l.includes(' new '))) assert.ok(out.some((o) => o.endsWith(line)), `${line} missing from ${JSON.stringify({ base, a, b, out })}`);
  }
});
test('merge: deleting a page loses to editing it', () => {
  const p = { kind: 'plan', name: 'P', text: 'a' };
  assert.deepEqual(M.mergeVault({ pages: { x: p } }, { pages: {}, order: [] }, { pages: { x: p }, order: ['x'] }).pages, {});
  assert.equal(M.mergeVault({ pages: { x: p } }, { pages: {}, order: [] }, { pages: { x: { ...p, text: 'b' } }, order: ['x'] }).pages.x.text, 'b');
});

test('recovery key round trips, forgiving the usual slips', () => {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const r = C.toRecovery(key);
  assert.equal(C.fromRecovery(r), key);
  assert.equal(C.fromRecovery(r.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o')), key);
  assert.equal(C.fromRecovery('nope'), null);
});

// ─── Against a real server ───
let base, dir, http, google, redis, sub = 'person-1';
const onRedis = process.env.STORE === 'redis';

// Just enough of Upstash's REST API, in memory.
function fakeRedis() {
  const data = new Map();
  const live = (k) => { const x = data.get(k); if (x && x.until && Date.now() > x.until) data.delete(k); return data.get(k); };
  const release = (k, mine) => (live(k)?.v === mine && data.delete(k) ? 1 : 0);
  const run = {
    GET: (k) => live(k)?.v ?? null,
    SET: (k, v, ...o) => { if (o.includes('NX') && live(k)) return null; const px = o.indexOf('PX'); data.set(k, { v: String(v), until: px < 0 ? 0 : Date.now() + +o[px + 1] }); return 'OK'; },
    DEL: (k) => (data.delete(k) ? 1 : 0),
    INCR: (k) => { const x = live(k) || { v: '0', until: 0 }; x.v = String(+x.v + 1); data.set(k, x); return +x.v; },
    PEXPIRE: (k, ms) => { const x = live(k); if (!x) return 0; x.until = Date.now() + +ms; return 1; },
    GETRANGE: (k, from, to) => { const s = live(k)?.v ?? '', n = s.length, at = (i) => (i < 0 ? Math.max(0, n + i) : i); return s.slice(at(+from), at(+to) + 1); },
    SCAN: (_c, _m, pattern) => ['0', [...data.keys()].filter((k) => k.startsWith(pattern.slice(0, -1)))],
    // The scripts in server/redis.mjs, in JavaScript (tests can't run Lua): swap a record, or release a lock.
    EVAL: (script, _n, k, mine, version, used, ttl, create) => {
      if (!script.includes('GETRANGE')) return release(k, mine);
      if (script.includes('SETRANGE')) { // touch: ARGV are the time and the expiry
        const x = live(k); if (!x) return 'gone';
        x.v = JSON.stringify({ ...JSON.parse(x.v), used: +mine }); x.until = Date.now() + version; return 'ok';
      }
      const cur = live(k) && JSON.parse(live(k).v);
      if (!cur && (create !== 1 || version)) return ['gone'];
      if ((cur ? cur.version : 0) !== version) return ['stale', String(cur ? cur.version : 0)];
      data.set(k, { v: JSON.stringify({ data: mine, version: version + 1, ...(cur?.owner ? { owner: cur.owner } : {}), used }), until: ttl ? Date.now() + ttl : 0 });
      return ['ok', String(version + 1)];
    },
  };
  const log = [], hook = { before: null };
  const server = createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    const [name, ...args] = JSON.parse(s);
    log.push([name, ...args]);
    if (hook.before) await hook.before(name, args);
    res.end(JSON.stringify({ result: run[name](...args) }));
  });
  return { server, data, log, hook };
}
test.before(async () => {
  google = createServer(async (req, res) => {
    for await (const _ of req);
    const claims = { aud: 'client', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, sub, email: 'someone@example.com' };
    res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` }));
  });
  await new Promise((ok) => google.listen(0, ok));
  dir = await mkdtemp(join(tmpdir(), 'dyna-'));
  http = createServer();
  await new Promise((ok) => http.listen(0, ok));
  base = `http://localhost:${http.address().port}`;
  const env = { DATA_DIR: dir, PUBLIC_URL: base, GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_URL: `http://localhost:${google.address().port}/token` };
  if (!onRedis) return http.on('request', (await createApp(env)).handler);
  // As deployed: the Vercel function, reached the way vercel.json's rewrite reaches it.
  redis = fakeRedis();
  await new Promise((ok) => redis.server.listen(0, ok));
  Object.assign(process.env, env, { KV_REST_API_URL: `http://localhost:${redis.server.address().port}`, KV_REST_API_TOKEN: 't' });
  const fn = (await import('../api/index.mjs')).default, files = (await createApp(env)).handler;
  http.on('request', async (req, res) => {
    if (!req.url.startsWith('/api/')) return files(req, res);
    // Vercel has read the body before the function sees the request.
    if (req.method === 'POST' || req.method === 'PUT') { let s = ''; for await (const c of req) s += c; req.body = s ? JSON.parse(s) : {}; }
    const u = new URL(req.url, base);
    req.url = `/api?route=${u.pathname.slice(5)}${u.search.replace('?', '&')}`;
    return fn(req, res);
  });
});
test.after(async () => { http.close(); google.close(); redis?.server.close(); await rm(dir, { recursive: true, force: true }); });

function device(pages = {}) {
  const d = {
    docs: structuredClone(pages), settings: { pomo: 25, theme: 'dark' }, run: null, notes: [], n: 0, net: true, samples: new Set(), saved: null, hang: null, held: [], lose: 0, // how many writes land without their answer getting here
  };
  const host = {
    pages: () => structuredClone(d.docs), order: () => Object.keys(d.docs),
    extras: () => structuredClone({ settings: d.settings, wins: { day: '', n: 0 }, pomoStreak: 0, run: d.run }),
    apply: (v) => { d.docs = Object.fromEntries(v.order.map((id) => [id, structuredClone(v.pages[id])])); d.settings = { ...v.settings }; d.run = structuredClone(v.run.v); },
    page: (id) => (d.docs[id] ? { ...d.docs[id] } : null),
    applyPage: (id, p) => { Object.assign(d.docs[id], p); },
    addPage: (p) => { const id = `got${d.n++}${Math.random()}`; d.docs[id] = { ...p }; return id; },
    untouched: (id) => d.samples.has(id), busy: () => false, backup: () => {}, changed: () => {}, note: (t) => d.notes.push(t),
  };
  d.sync = C.createSync({ host, server: base, storage: { get: () => d.saved, set: (s) => { d.saved = s; } }, fetch: async (u, o) => {
    if (!d.net) throw new TypeError('offline');
    if (d.hang?.(String(u), o)) await new Promise((ok, no) => d.held.push({ ok, no })); // no answer, until a test lets go
    const res = await fetch(u, o);
    if (d.lose && o.method === 'PUT' && res.ok) { d.lose--; throw new TypeError('the answer was lost'); }
    return res;
  } });
  return d;
}
const page = (text, name = 'Today') => ({ kind: 'plan', name, text });
async function signIn(d) {
  const start = await fetch(await d.sync.signInUrl('web'), { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const back = await fetch(`${base}/api/auth/callback?code=c&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  await d.sync.redeem(back.headers.get('location').split('#auth=')[1]);
}

test('live link: both sides see each other, offline edits merge, the owner can end it', async () => {
  const a = device({ p: page('Write - 20') }), b = device();
  const url = await a.sync.share('p');
  const id = await b.sync.join(url.split('#p=')[1]);
  assert.equal(b.docs[id].text, 'Write - 20');
  b.docs[id].text = L('✓ Write - 20', 'Email - 10'); await b.sync.sync(); await a.sync.sync();
  assert.equal(a.docs.p.text, L('✓ Write - 20', 'Email - 10'));
  a.net = false; a.docs.p.text += '\nfrom a'; await a.sync.sync(); assert.equal(a.sync.status().error, 'offline');
  b.docs[id].text += '\nfrom b'; await b.sync.sync();
  a.net = true; await a.sync.sync(); await b.sync.sync();
  assert.equal(a.docs.p.text, b.docs[id].text);
  assert.match(a.docs.p.text, /from a/); assert.match(a.docs.p.text, /from b/);
  await a.sync.stop('p'); await b.sync.sync();
  assert.equal(b.sync.linked(id), null); assert.equal(b.notes.length, 1); assert.ok(b.docs[id], 'their copy stays');
});

test('live link: deleting your shared page ends the link', async () => {
  const a = device({ p: page('x') }), b = device();
  const id = await b.sync.join((await a.sync.share('p')).split('#p=')[1]);
  delete a.docs.p; await a.sync.sync(); await b.sync.sync();
  assert.equal(b.sync.linked(id), null); assert.ok(b.docs[id]);
});

test('account: a second device needs the recovery key, then everything follows, unreadable to the server', async () => {
  const mac = device({ m1: page('secret plan - 20') }), web = device({ s1: page('sample', 'Sample') });
  web.samples.add('s1'); web.settings.theme = 'light';
  await signIn(mac);
  assert.ok(mac.sync.account().isNew);
  await signIn(web);
  assert.equal(web.sync.account().key, null);
  assert.equal(await web.sync.enterKey(C.toRecovery(Buffer.alloc(32, 1).toString('base64url'))), false);
  assert.equal(await web.sync.enterKey(mac.sync.recoveryKey()), true);
  assert.deepEqual(Object.keys(web.docs), ['m1'], 'untouched sample stays behind');
  assert.equal(web.settings.theme, 'dark', 'the account’s settings win on a new device');

  web.docs.m1.text = L('secret plan - 20', 'from web - 5'); web.docs.w = page('new page', 'W'); web.settings.pomo = 50;
  await web.sync.sync(); await mac.sync.sync();
  assert.deepEqual(mac.docs, web.docs); assert.equal(mac.settings.pomo, 50);

  // The timer: the last person to touch it wins, and only that device rings.
  mac.run = { docId: 'm1', phase: 'running' }; mac.sync.touchedRun(); await mac.sync.sync(); await web.sync.sync();
  assert.equal(web.run.phase, 'running'); assert.equal(web.sync.quiet(), true); assert.equal(mac.sync.quiet(), false);
  await new Promise((ok) => setTimeout(ok, 5));
  web.run = { docId: 'm1', phase: 'paused' }; web.sync.touchedRun(); await web.sync.sync(); await mac.sync.sync();
  assert.equal(mac.run.phase, 'paused'); assert.equal(mac.sync.quiet(), true);

  delete mac.docs.w; await mac.sync.sync(); await web.sync.sync();
  assert.equal(web.docs.w, undefined);

  // A live link made on one device follows the account to the other.
  await mac.sync.share('m1'); await mac.sync.sync(); await web.sync.sync();
  assert.ok(web.sync.linked('m1'));
  assert.equal(web.docs.m1.text, mac.docs.m1.text, 'the two routes don’t double lines');

  const stored = [];
  if (onRedis) stored.push(...[...redis.data.values()].map((x) => x.v));
  else for (const kind of ['vaults', 'rooms']) for (const f of await readdir(join(dir, kind))) stored.push(await readFile(join(dir, kind, f), 'utf8'));
  assert.ok(stored.length);
  for (const s of stored) assert.doesNotMatch(s, /secret plan/);

  // Signing out and in again doesn't double anything.
  await web.sync.signOut(); web.docs.m1.text += '\nwhile out - 1'; await signIn(web); await mac.sync.sync();
  assert.equal(mac.docs.m1.text, web.docs.m1.text);
  assert.equal(mac.docs.m1.text.split('from web').length, 2);

  await mac.sync.deleteAccount(); await web.sync.sync();
  assert.equal(web.sync.account(), null); assert.ok(web.docs.m1, 'pages stay on the device');
});

test('account: a device that lost its pages doesn’t delete them everywhere', async () => {
  sub = 'person-3';
  const a = device({ x: page('one', 'One'), y: page('two', 'Two') }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  b.docs = { fresh: page('sample', 'Sample') }; b.samples.add('fresh');
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(Object.keys(a.docs).sort(), ['x', 'y']);
  assert.deepEqual(Object.keys(b.docs).sort(), ['x', 'y']);
});

test('account: a sign-in finishes on the server it started with', async () => {
  sub = 'person-4';
  const d = device();
  const start = await fetch(await d.sync.signInUrl('web'), { redirect: 'manual' });
  d.sync.setServer('https://elsewhere.invalid');
  const back = await fetch(`${base}/api/auth/callback?code=c&state=${new URL(start.headers.get('location')).searchParams.get('state')}`, { redirect: 'manual' });
  await d.sync.redeem(back.headers.get('location').split('#auth=')[1]);
  assert.ok(d.sync.account()); assert.equal(d.sync.server(), base);
});

test('server: sign-in codes need the right secret and work once; web files can’t be escaped', async () => {
  sub = 'person-2';
  const d = device();
  const start = await fetch(await d.sync.signInUrl('app'), { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const html = await (await fetch(`${base}/api/auth/callback?code=c&state=${state}`)).text();
  const code = /p=A([\w-]+)/.exec(html)[1];
  const redeem = (verifier) => fetch(`${base}/api/auth/redeem`, { method: 'POST', body: JSON.stringify({ code, verifier }) });
  assert.equal((await redeem('wrong')).status, 400);
  assert.equal((await redeem(JSON.parse(d.saved).verifier)).status, 400, 'used up');
  assert.equal((await fetch(`${base}/api/vault`)).status, 401);
  assert.equal((await fetch(`${base}/app/..%2fserver%2fserver.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/app/`)).status, 200);
});

// ─── "Anything new?" ───
const ask = (path, token) => fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });

test('checks: unchanged says so, a change brings the data, and ended things end at once', async () => {
  sub = 'person-5';
  const a = device({ p: page('Write - 20') }), b = device();
  await signIn(a); await signIn(b);
  const v = JSON.parse(a.saved).version, token = a.sync.account().token, other = b.sync.account().token;
  assert.deepEqual(await (await ask(`/api/vault?v=${v}`, token)).json(), { version: v });
  for (const stale of [0, v - 1, v + 1]) assert.ok((await (await ask(`/api/vault?v=${stale}`, token)).json()).data, `v=${stale}`);
  a.docs.p.text += '\nmore'; await a.sync.sync();
  const next = await (await ask(`/api/vault?v=${v}`, token)).json();
  assert.equal(next.version, v + 1); assert.ok(next.data);

  await a.sync.share('p');
  const link = a.sync.linked('p'), room = `/api/rooms/${link.r}?v=1`;
  assert.deepEqual(await (await ask(room)).json(), { version: 1 });
  await a.sync.stop('p');
  assert.equal((await ask(room)).status, 404);

  const now = JSON.parse(a.saved).version;
  await b.sync.signOut();
  assert.equal((await ask(`/api/vault?v=${now}`, other)).status, 401);
  await signIn(b); const again = b.sync.account().token;
  await a.sync.deleteAccount();
  assert.equal((await ask(`/api/vault?v=${now}`, token)).status, 401);
  assert.equal((await ask(`/api/vault?v=${now}`, again)).status, 401, 'its other sessions too');
});

test('checks on Redis: few commands, never the whole blob, and the daily touch still happens', { skip: !onRedis }, async () => {
  sub = 'person-6';
  const a = device({ p: page('Write - 20') });
  await signIn(a); await a.sync.share('p'); await a.sync.sync(); await a.sync.sync();
  const st = JSON.parse(a.saved), token = st.account.token, vault = `/api/vault?v=${st.version}`, room = `/api/rooms/${st.links.p.r}?v=1`;
  const spent = async (path, t) => { redis.log.length = 0; const r = await ask(path, t); assert.equal(r.status, 200); return redis.log.map((c) => c[0]).filter((c) => c !== 'PEXPIRE'); };
  await ask(vault, token); // the session is known for a minute from here
  assert.deepEqual(await spent(vault, token), ['GETRANGE']);
  assert.deepEqual(await spent(room), ['GETRANGE']);

  // An instance from before this change writes the same record and nothing else: it's still noticed.
  const vk = `dyna-preview:vaults:${st.account.id}`, rk = `dyna-preview:rooms:${st.links.p.r}`;
  const edit = (k, f) => { const x = redis.data.get(k); x.v = JSON.stringify(f(JSON.parse(x.v))); return x; };
  edit(vk, (x) => ({ ...x, version: x.version + 1, used: Date.now() }));
  assert.ok((await (await ask(vault, token)).json()).data);

  const old = Date.now() - 2 * 864e5, sk = [...redis.data.keys()].find((k) => k.includes(':sessions:') && JSON.parse(redis.data.get(k).v).account === st.account.id);
  edit(sk, (x) => ({ ...x, seen: old })).until = Date.now() + 12e4;
  edit(rk, (x) => ({ ...x, used: old })).until = Date.now() + 12e4;
  const real = Date.now; Date.now = () => real() + 61e3; // past the minute a session is known for
  try { await ask(vault, token); await ask(room); } finally { Date.now = real; }
  for (const [k, field] of [[sk, 'seen'], [rk, 'used']]) {
    const x = redis.data.get(k);
    assert.ok(JSON.parse(x.v)[field] > old, field); assert.ok(x.until > Date.now() + 864e5, `${field}: expiry moved`);
  }
});

test('limits: every request is counted here for free, new links across instances', { skip: !onRedis }, async () => {
  const store = redisStore(`http://localhost:${redis.server.address().port}`, 't', 'limits');
  const start = async () => { const { handler } = await createApp({ store, PUBLIC_URL: base, TRUST_PROXY: '1' }); const s = createServer(handler); await new Promise((ok) => s.listen(0, ok)); return s; };
  const one = await start(), two = await start();
  const on = (s, path, ip, o = {}) => fetch(`http://localhost:${s.address().port}${path}`, { ...o, headers: { 'x-forwarded-for': ip } }).then(async (r) => { await r.text(); return r.status; });
  try {
    redis.log.length = 0;
    for (let i = 0; i < 900; i++) assert.equal(await on(one, '/api/config', '1.1.1.1'), 200);
    assert.equal(await on(one, '/api/config', '1.1.1.1'), 429);
    assert.equal(await on(one, '/api/config', '2.2.2.2'), 200, 'someone else is fine');
    assert.equal(redis.log.length, 0);
    const make = (s) => on(s, '/api/rooms', '3.3.3.3', { method: 'POST', body: JSON.stringify({ data: 'x'.repeat(40) }) });
    const codes = []; for (let i = 0; i < 31; i++) codes.push(await make(i % 2 ? one : two));
    // The hour may roll over mid-test.
    assert.ok(codes[30] === 429 || new Date().getMinutes() === 0); assert.ok(codes.slice(0, 30).every((c) => c === 200));
  } finally { one.close(); two.close(); }
});

test('a session is remembered for a minute: signing out ends it here at once, elsewhere within the minute', { skip: !onRedis }, async () => {
  sub = 'person-known';
  const a = device({ p: page('Write - 20') }); await signIn(a);
  const { version } = JSON.parse(a.saved), token = a.sync.account().token, path = `/api/vault?v=${version}`;
  const store = redisStore(`http://localhost:${redis.server.address().port}`, 't', 'dyna-preview');
  const other = createServer((await createApp({ store, PUBLIC_URL: base })).handler); await new Promise((ok) => other.listen(0, ok));
  const there = () => fetch(`http://localhost:${other.address().port}${path}`, { headers: { authorization: `Bearer ${token}` } }).then(async (r) => { await r.text(); return r.status; });
  const real = Date.now;
  try {
    assert.equal(await there(), 200);
    await a.sync.signOut();
    assert.equal((await ask(path, token)).status, 401);
    assert.equal(await there(), 200);
    Date.now = () => real() + 61e3;
    assert.equal(await there(), 401);
  } finally { Date.now = real; other.close(); }
});

// ─── Overlapping edits ───
test('overlap: changes to different parts of one line join', () => {
  const m = M.mergeText;
  assert.equal(m('Write', 'Write the', 'Write - 20'), 'Write the - 20');
  assert.equal(m('Write report - 20', 'Write big report - 20', 'Write report - 30'), 'Write big report - 30');
  assert.equal(m('one two three', 'ONE two three', 'one two THREE'), 'ONE two THREE');
  assert.equal(m(L('a', 'b'), L('a', '  b'), L('a', 'b more')), L('a', '  b more'));
  assert.equal(m('Write', 'Write the', 'Write big'), L('Write the', 'Write big'), 'the same words changed twice: both kept');
});
test('overlap: a half-typed line gives way to the finished one, either way round', () => {
  for (const [b, x, y, out] of [
    ['a', L('a', 'Ema'), L('a', 'Email bob'), L('a', 'Email bob')], ['', 'Hel', 'Hello', 'Hello'],
    ['Write', 'Write the', 'Write the report', 'Write the report'], ['Write', 'Write - 2', 'Write - 20', 'Write - 20'],
  ]) { assert.equal(M.mergeText(b, x, y), out); assert.equal(M.mergeText(b, y, x), out); }
  assert.equal(M.mergeText('Ema', 'Email', 'Email bob'), 'Email bob');
});
test('overlap: the caret keeps its place in the line', () => {
  assert.equal(M.followCol('Write - 20', 'Write big - 20', 5), 5);
  assert.equal(M.followCol('report - 20', 'big report - 20', 6), 10);
  assert.equal(M.followCol('Write', 'Write more', 5), 5);
});
test('overlap: two devices that each add a page settle on one order', async () => {
  sub = 'person-7';
  const a = device({ x: page('x', 'X') }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  a.docs.a = page('a', 'A'); b.docs.b = page('b', 'B');
  for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
  const v = JSON.parse(a.saved).version;
  for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
  assert.equal(JSON.parse(a.saved).version, v, 'still writing with nothing to say');
  assert.deepEqual(Object.keys(a.docs), Object.keys(b.docs));
});
test('overlap: one person typing on a page that is shared and in the account never sees doubles', async () => {
  sub = 'person-8';
  const a = device({ p: page('plan') }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
  let seed = 11; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  const drafts = ['plan', 'plan\nWrite', 'plan\nWrite x', 'plan\nDraft', 'plan\nDraft it - 5', 'plan\nSend - 5', 'plan\nSend it - 10', 'Plan B\nSend it - 10', 'Plan C\nPost - 10'];
  for (let round = 0; round < 6; round++) {
    const work = [];
    for (const text of drafts) { a.docs.p.text = `${text} ${round}`; work.push(a.sync.sync(), b.sync.sync()); await new Promise((ok) => setTimeout(ok, rnd(12))); }
    await Promise.all(work); for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
    assert.equal(a.docs.p.text, `${drafts.at(-1)} ${round}`); assert.equal(b.docs.p.text, a.docs.p.text);
  }
  const v = JSON.parse(a.saved).version; await a.sync.sync(); await b.sync.sync();
  assert.equal(JSON.parse(a.saved).version, v);
});
test('overlap: two people typing on different lines at once lose and double nothing', async () => {
  const a = device({ p: page(L('top', 'middle', 'end')) }), b = device();
  const id = await b.sync.join((await a.sync.share('p')).split('#p=')[1]);
  const set = (d, k, i, s) => { const x = d.docs[k].text.split('\n'); const at = x.findIndex((l) => l.startsWith(i)); x[at] = s; d.docs[k].text = x.join('\n'); };
  const A = 'top is being written by a - 20', B = 'end is being written by b - 30', work = [];
  for (let n = 4; n <= A.length; n++) { set(a, 'p', 'top', A.slice(0, n)); set(b, id, 'end', B.slice(0, n)); work.push(a.sync.sync(), b.sync.sync()); await new Promise((ok) => setTimeout(ok, 3)); }
  await Promise.all(work); for (let i = 0; i < 2; i++) { await a.sync.sync(); await b.sync.sync(); }
  assert.equal(a.docs.p.text, L(A, 'middle', B)); assert.equal(b.docs[id].text, a.docs.p.text);
});
test('overlap: a shared page keeps its words when the link fails part of the time', async () => {
  sub = 'person-10';
  const a = device({ p: page(L('top', 'end')) }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
  const real = globalThis.fetch; let n = 0, down = true;
  globalThis.fetch = (u, o) => (down && String(u).includes('/api/rooms/') && ++n % 3 === 0 ? Promise.reject(new TypeError('down')) : real(u, o));
  try {
    const A = 'top by a - 20', B = 'end by b - 30', work = [];
    const set = (d, i, s) => { const x = d.docs.p.text.split('\n'); x[x.findIndex((l) => l.startsWith(i))] = s; d.docs.p.text = x.join('\n'); };
    for (let k = 4; k <= A.length; k++) { set(a, 'top', A.slice(0, k)); set(b, 'end', B.slice(0, k)); work.push(a.sync.sync(), b.sync.sync()); await new Promise((ok) => setTimeout(ok, 3)); }
    await Promise.all(work); down = false; for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
    assert.equal(a.docs.p.text, L(A, B)); assert.equal(b.docs.p.text, L(A, B));
  } finally { globalThis.fetch = real; }
});
test('overlap: words an older version put in the account before the link are never written over', async () => {
  sub = 'person-11';
  const a = device({ p: page('Write') }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
  // Up to 2.9 a device sent to the account first and the link second. Here is the moment in between.
  const st = JSON.parse(b.saved), head = { authorization: `Bearer ${st.account.token}` };
  const vault = async () => { const v = await (await ask('/api/vault?v=0', st.account.token)).json(); return { version: v.version, v: await C.open(st.account.key, v.data) }; };
  const now = await vault(); now.v.pages.p.text = L('Write', 'Call mom');
  await fetch(`${base}/api/vault`, { method: 'PUT', headers: head, body: JSON.stringify({ version: now.version, data: await C.seal(st.account.key, now.v) }) });
  a.docs.p.text = 'Write more';
  for (let i = 0; i < 3; i++) await a.sync.sync();
  assert.equal((await vault()).v.pages.p.text, L('Write', 'Call mom'), 'still there for the device that wrote it');
  // Then the link gets them, and the account's copy catches up.
  b.docs.p.text = L('Write', 'Call mom');
  for (let i = 0; i < 3; i++) { await b.sync.sync(); await a.sync.sync(); }
  assert.equal(a.docs.p.text, L('Write more', 'Call mom')); assert.equal(b.docs.p.text, a.docs.p.text);
  assert.equal((await vault()).v.pages.p.text, a.docs.p.text);
});
test('overlap: state saved by 2.9 carries over, words the account lacks included', async () => {
  sub = 'person-12';
  const a = device({ p: page('one') }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
  // As 2.9 leaves it when it sent to the link but not yet to the account: only { base, version }.
  a.docs.p.text = L('one', 'two'); await a.sync.sync();
  const st = JSON.parse(a.saved); st.rooms.p = { base: st.rooms.p.base, version: st.rooms.p.version }; st.base.pages.p.text = 'one';
  const v = await (await ask('/api/vault?v=0', st.account.token)).json(), old = await C.open(st.account.key, v.data); old.pages.p.text = 'one';
  await fetch(`${base}/api/vault`, { method: 'PUT', headers: { authorization: `Bearer ${st.account.token}` }, body: JSON.stringify({ version: v.version, data: await C.seal(st.account.key, old) }) });
  a.saved = JSON.stringify({ ...st, version: v.version + 1 }); a.sync.reload();
  await a.sync.sync(); await b.sync.sync();
  assert.equal(a.docs.p.text, L('one', 'two')); assert.equal(b.docs.p.text, a.docs.p.text);
  const after = await (await ask('/api/vault?v=0', st.account.token)).json();
  assert.equal((await C.open(st.account.key, after.data)).pages.p.text, L('one', 'two'), 'the account has them now');
});
test('checks on Redis: noting that an idle link was used never undoes a write', { skip: !onRedis }, async () => {
  const a = device({ p: page('old words') }); await a.sync.share('p');
  const link = a.sync.linked('p'), room = `/api/rooms/${link.r}`, key = `dyna-preview:rooms:${link.r}`, words = 'n'.repeat(40);
  const x = redis.data.get(key); x.v = JSON.stringify({ ...JSON.parse(x.v), used: Date.now() - 2 * 864e5 });
  // Someone else's write lands at the last moment before the visit is noted.
  let put = null;
  redis.hook.before = async (name, args) => {
    if (put || name.startsWith('GET') || !args.includes(key)) return;
    put = {}; put = await fetch(base + room, { method: 'PUT', body: JSON.stringify({ data: words, version: 1 }) });
  };
  try { await ask(`${room}?v=0`); } finally { redis.hook.before = null; }
  assert.equal(put?.status, 200);
  const now = JSON.parse(redis.data.get(key).v);
  assert.equal(now.version, 2); assert.equal(now.data, words); assert.ok(now.used > Date.now() - 6e4);
});
test('writes on Redis: one trip and few commands', { skip: !onRedis }, async () => {
  sub = 'person-9';
  const a = device({ p: page('one'), q: page('two', 'Q') });
  await signIn(a); await a.sync.share('q'); await a.sync.sync();
  const cost = () => redis.log.reduce((n, c) => n + (c[0] === 'PEXPIRE' ? 0 : c[0] === 'EVAL' ? 3 : 1), 0);
  const st = JSON.parse(a.saved);
  const put = async (path, version, token) => { redis.log.length = 0; const r = await fetch(base + path, { method: 'PUT', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ data: 'x'.repeat(40), version }) }); return [r.status, cost()]; };
  assert.deepEqual(await put('/api/vault', st.version, st.account.token), [200, 3]);
  assert.deepEqual(await put(`/api/rooms/${st.links.q.r}`, 1), [200, 3]);
  assert.equal((await put('/api/vault', st.version, st.account.token))[0], 409);
  assert.equal((await put('/api/rooms/nosuchroom12', 0))[0], 404);
  const room = JSON.parse(redis.data.get(`dyna-preview:rooms:${st.links.q.r}`).v);
  assert.deepEqual(Object.keys(room), ['data', 'version', 'owner', 'used']);
});

// ─── A write that lands while its answer is lost, then another edit ───
const START = L('Write - 10', 'Read - 5');
const TWICE = {
  'a number changed twice': [L('Write - 15', 'Read - 5'), L('Write - 25', 'Read - 5')],
  'a line added, then deleted': [L(START, 'Call Sam - 5'), START],
  'a line reworded twice': [L('Write - 10', 'Skim notes - 5'), L('Write - 10', 'Study maps - 5')],
};
for (const via of ['live link', 'account']) for (const lost of [1, 2]) {
  test(`${via}, ${lost === 1 ? 'an answer lost' : 'two answers lost'}: what you wrote last stays, and so does theirs`, async () => {
    sub = `lost-${via}-${lost}`;
    const a = device({ p: page(START) }), b = device(); let id = 'p';
    if (via === 'account') { await signIn(a); const key = a.sync.recoveryKey(); await signIn(b); await b.sync.enterKey(key); }
    else id = await b.sync.join((await a.sync.share('p')).split('#p=')[1]);
    for (const [what, [first, second]] of Object.entries(TWICE)) {
      a.docs.p.text = START; await a.sync.sync(); await b.sync.sync(); assert.equal(b.docs[id].text, START);
      a.lose = lost;
      for (const text of lost === 2 ? [L('Warm up - 5', START), first] : [first]) { a.docs.p.text = text; await a.sync.sync(); assert.equal(a.sync.status().error, 'offline', what); }
      a.sync.reload(); // as another tab, or the app opened again, would find it
      a.docs.p.text = second; await a.sync.sync(); await a.sync.sync();
      assert.equal(a.docs.p.text, second, what);
      await b.sync.sync(); assert.equal(b.docs[id].text, second, what);
      b.docs[id].text += '\nfrom b'; await b.sync.sync(); await a.sync.sync();
      assert.equal(a.docs.p.text, L(second, 'from b'), what);
      assert.deepEqual(JSON.parse(a.saved).sent, {}, 'nothing left to remember');
    }
  });
}

for (const via of ['live link', 'account']) test(`${via}, an answer lost and someone else writing on top: what you deleted stays deleted`, async () => {
  sub = `lost-under-${via}`;
  const a = device({ p: page(START) }), b = device(); let id = 'p';
  if (via === 'account') { await signIn(a); const key = a.sync.recoveryKey(); await signIn(b); await b.sync.enterKey(key); }
  else id = await b.sync.join((await a.sync.share('p')).split('#p=')[1]);
  await a.sync.sync(); await b.sync.sync();
  a.lose = 1; a.docs.p.text = L('Write - 15', 'Read - 5', 'Call'); await a.sync.sync(); assert.equal(a.sync.status().error, 'offline');
  for (const x of ['from b', 'more from b']) { await b.sync.sync(); b.docs[id].text = L(x, b.docs[id].text); await b.sync.sync(); }
  a.sync.reload(); a.docs.p.text = L('Write - 25', 'Read - 5');
  for (let i = 0; i < 2; i++) { await a.sync.sync(); await b.sync.sync(); }
  assert.equal(a.docs.p.text, L('more from b', 'from b', 'Write - 25', 'Read - 5')); assert.equal(b.docs[id].text, a.docs.p.text);
  assert.deepEqual(JSON.parse(a.saved).sent, {});
});
test('answers that never come: what’s kept to recognise them stays small', async () => {
  const a = device({ p: page('x') }); await a.sync.share('p');
  a.hang = (u, o) => { if (o.method === 'PUT') throw new TypeError('down'); }; // sends fail, and the last lands unanswered
  for (let i = 0; i < 12; i++) { if (i === 11) { a.hang = null; a.lose = 1; } a.docs.p.text = `${i} `.padEnd(150000, 'long words '); await a.sync.sync(); }
  const st = JSON.parse(a.saved), { r } = a.sync.linked('p'), names = st.sent[r];
  assert.equal(names.length, 8); assert.ok(st.said[r][names.at(-1)], 'the newest is kept'); assert.ok(JSON.stringify(st.said).length < 4e5);
  // As 2.9.2 looks for it, in case someone goes back to that: the start of what the server has.
  const { data } = await (await ask(`/api/rooms/${r}?v=0`)).json(); assert.ok(names.includes(data.slice(0, 16)));
  await a.sync.sync(); const after = JSON.parse(a.saved); assert.deepEqual([after.sent, after.said], [{}, {}]);
});

// ─── Joining an account with a timer on one side or both ───
const going = (docId, n, phase = 'running') => ({ docId, phase, segStart: n });
const HERE = { p: page('Mine - 20', 'Mine') }, THERE = { q: page('Theirs - 20', 'Theirs') };
const wait = () => new Promise((ok) => setTimeout(ok, 5));
// The server allows 30 sign-ins a minute, so each of these comes a minute after the last.
const realNow = Date.now; let ahead = 0;
test.after(() => { Date.now = realNow; });
/** `steps` are what each device does to its timer, in order, before `b` joins `a`'s account. */
async function joinWith(name, { here = HERE, there = THERE, steps, samples = [] }) {
  ahead += 61e3; Date.now = () => realNow() + ahead;
  sub = `join-${name}`; const a = device(there), b = device(here); samples.forEach((id) => b.samples.add(id));
  await signIn(a); const key = a.sync.recoveryKey();
  for (const [who, run] of steps) { const d = who === 'here' ? b : a; d.run = run; d.sync.touchedRun(); await wait(); }
  await a.sync.sync(); await signIn(b); await b.sync.enterKey(key); await a.sync.sync(); await b.sync.sync();
  assert.deepEqual(a.run, b.run, 'both devices agree'); return { a, b };
}
const JOINS = [
  ['running here, none there', [['here', going('p', 1)]], going('p', 1)],
  ['paused here, none there', [['here', going('p', 1, 'paused')]], going('p', 1, 'paused')],
  ['running here, one there ended since', [['here', going('p', 1)], ['there', going('q', 2)], ['there', null]], going('p', 1)],
  ['running here, one there finished since', [['here', going('p', 1)], ['there', going('q', 2, 'done')]], going('p', 1)],
  ['running on both, touched last here', [['there', going('q', 1)], ['here', going('p', 2)]], going('p', 2)],
  ['running on both, touched last there', [['here', going('p', 1)], ['there', going('q', 2)]], going('q', 2)],
  ['running there only', [['there', going('q', 1)]], going('q', 1)],
  ['running there, one here ended since', [['there', going('q', 1)], ['here', going('p', 2)], ['here', null]], going('q', 1)],
];
for (const [name, steps, want] of JOINS) test(`joining an account, timer ${name}`, async () => {
  const { a, b } = await joinWith(name, { steps }); assert.deepEqual(b.run, want);
  for (const d of [a, b]) assert.deepEqual(Object.keys(d.docs).sort(), ['p', 'q']);
  assert.equal(b.sync.quiet(), want.docId === 'q', 'the device whose timer it is rings');
  // From here on it's an ordinary timer: ending it on either device ends it on both.
  a.run = null; a.sync.touchedRun(); await a.sync.sync(); await b.sync.sync(); assert.equal(b.run, null);
});
test('joining an account with the timer on a sample page: the page stays with it', async () => {
  const { a, b } = await joinWith('sample', { steps: [['here', going('p', 1)]], samples: ['p'] });
  assert.deepEqual(b.run, going('p', 1)); assert.ok(b.docs.p && a.docs.p);
  const other = await joinWith('sample idle', { steps: [['there', going('q', 1)]], samples: ['p'] }); assert.deepEqual(Object.keys(other.b.docs), ['q'], 'without a timer it still makes way');
});
test('joining an account that has the same page: one copy, and the timer goes on there', async () => {
  const { b } = await joinWith('twin', { here: { p: page('Same - 20') }, there: { q: page('Same - 20') }, steps: [['here', going('p', 1)]] });
  assert.deepEqual(Object.keys(b.docs), ['q']); assert.deepEqual(b.run, going('q', 1));
});

// ─── A server that takes a request and never answers ───
const soon = async (is, what, ms = 4000) => { const end = realNow() + ms; while (!is()) { if (realNow() > end) assert.fail(`still waiting: ${what}`); await new Promise((ok) => setTimeout(ok, 10)); } };
const letGo = (d, how = 'ok') => { d.hang = null; d.held.splice(0).forEach((h) => h[how](new TypeError('gave up'))); };
for (const end of ['ok', 'no']) test(`a link that hangs holds up nothing else, then ${end === 'ok' ? 'answers' : 'gives up'}`, async () => {
  ahead += 61e3; Date.now = () => realNow() + ahead; sub = `hang-link-${end}`;
  const a = device({ p: page('Stuck'), q: page('Free', 'Free'), r: page('Alone', 'Alone') }), b = device(), c = device();
  await signIn(a); const key = a.sync.recoveryKey(); await signIn(b); await b.sync.enterKey(key);
  await a.sync.share('p'); const id = await c.sync.join((await a.sync.share('q')).split('#p=')[1]); await a.sync.sync(); await b.sync.sync();
  const room = `/api/rooms/${a.sync.linked('p').r}`; a.hang = (u) => u.includes(room);
  a.docs.p.text = L('Stuck', 'waits'); a.docs.q.text = L('Free', 'one'); a.docs.r.text = L('Alone', 'one');
  const round = a.sync.sync();
  await soon(() => a.held.length, 'the link to hang');
  await soon(() => { c.sync.sync(); return c.docs[id].text === L('Free', 'one'); }, 'the other link');
  await soon(() => { b.sync.sync(); return b.docs.r.text === L('Alone', 'one'); }, 'the account');
  assert.equal(b.docs.p.text, 'Stuck', 'words the link hasn’t had wait for it');
  // And again, with that request still out: what's written next goes too, both ways.
  a.docs.r.text = L('Alone', 'one', 'two'); a.docs.q.text = L('Free', 'one', 'two'); a.sync.sync();
  await soon(() => { b.sync.sync(); c.sync.sync(); return b.docs.r.text === a.docs.r.text && c.docs[id].text === a.docs.q.text; }, 'the next edits');
  b.docs.r.text += '\nfrom b'; await b.sync.sync();
  await soon(() => { a.sync.sync(); return a.docs.r.text === b.docs.r.text; }, 'b’s edit to arrive');
  assert.equal(a.held.length, 1, 'one request at a time to a link');
  letGo(a, end); await round; await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(a.docs.p.text, L('Stuck', 'waits')); assert.deepEqual(b.docs, a.docs);
  assert.equal(a.sync.status().error, ''); assert.deepEqual(JSON.parse(a.saved).sent, {});
});
test('an account that hangs doesn’t hold up a live link', async () => {
  ahead += 61e3; Date.now = () => realNow() + ahead; sub = 'hang-account';
  const a = device({ p: page('Shared'), r: page('Alone', 'Alone') }), c = device();
  await signIn(a); const id = await c.sync.join((await a.sync.share('p')).split('#p=')[1]); await a.sync.sync();
  a.hang = (u) => u.includes('/api/vault');
  a.docs.r.text = 'Alone now'; const round = a.sync.sync(); await soon(() => a.held.length, 'the account to hang');
  for (const x of ['one', 'two']) { a.docs.p.text += `\n${x}`; a.sync.sync(); await soon(() => { c.sync.sync(); return c.docs[id].text === a.docs.p.text; }, x); }
  assert.equal(a.held.length, 1);
  letGo(a, 'no'); await round; await a.sync.sync(); assert.equal(a.sync.status().error, '');
});
test('a link ended while a request to it hangs doesn’t come back', async () => {
  const a = device({ p: page('x') }); await a.sync.share('p'); const room = a.sync.linked('p').r;
  a.hang = (u, o) => o.method === 'PUT' && u.includes(room); a.docs.p.text = 'xy';
  const round = a.sync.sync(); await soon(() => a.held.length, 'the write to hang');
  a.sync.stop('p'); await soon(() => !a.sync.linked('p'), 'the link to end');
  letGo(a, 'no'); await round; await a.sync.sync();
  const st = JSON.parse(a.saved); assert.deepEqual([st.links, st.rooms], [{}, {}]); assert.equal(a.sync.status().error, '');
});
test('answers that come late, in any order: nothing is lost or doubled (random edits)', async () => {
  ahead += 3601e3; // links can only be made so often in an hour
  for (let run = 0; run < 12; run++) {
    ahead += 61e3; Date.now = () => realNow() + ahead; sub = `late-${run}`;
    let seed = 101 + run * 7919; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
    const a = device({ p: page(L('top', 'end')), r: page(L('top', 'end'), 'R') }), b = device();
    await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
    const real = globalThis.fetch; let slow = true;
    globalThis.fetch = async (u, o) => {
      if (slow && !rnd(3)) await new Promise((ok) => setTimeout(ok, rnd(8) ? rnd(60) : 1700)); // now and then longer than the account waits for a link
      const res = await real(u, o); if (slow && !rnd(4)) await new Promise((ok) => setTimeout(ok, rnd(60))); return res;
    };
    try {
      const set = (d, pg, i, s) => { const x = d.docs[pg].text.split('\n'); x[x.findIndex((l) => l.startsWith(i))] = s; d.docs[pg].text = x.join('\n'); };
      const A = 'top by a - 20', B = 'end by b - 30', work = [];
      for (let k = 4; k <= A.length; k++) { for (const pg of ['p', 'r']) { set(a, pg, 'top', A.slice(0, k)); set(b, pg, 'end', B.slice(0, k)); } work.push(a.sync.sync(), b.sync.sync()); await new Promise((ok) => setTimeout(ok, rnd(40))); }
      await Promise.all(work); slow = false; for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
      for (const pg of ['p', 'r']) { assert.equal(a.docs[pg].text, L(A, B), `run ${run}, page ${pg}`); assert.equal(b.docs[pg].text, L(A, B), `run ${run}, page ${pg}`); }
    } finally { globalThis.fetch = real; }
  }
});
for (const others of [false, true]) test(`offline after an answer lost, ${others ? 'someone else writes' : 'nobody else writes'}`, async () => {
  const a = device({ p: page(START) }), b = device(); const id = await b.sync.join((await a.sync.share('p')).split('#p=')[1]);
  a.docs.p.text = L('Write - 15', 'Read - 5'); a.lose = 1; await a.sync.sync();
  a.net = false; for (let i = 0; i < 9; i++) { a.docs.p.text = L(`Write - ${30 + i}`, 'Read - 5'); await a.sync.sync(); } a.net = true;
  if (others) { await b.sync.sync(); b.docs[id].text += '\nfrom b'; await b.sync.sync(); }
  for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
  assert.equal(a.docs.p.text, L('Write - 38', 'Read - 5', ...(others ? ['from b'] : [])));
});
test('an ended link leaves no words behind in the saved state', async () => {
  const a = device({ p: page('x') }); await a.sync.share('p'); a.lose = 1; a.docs.p.text = 'private words'; await a.sync.sync();
  await a.sync.stop('p'); await a.sync.sync(); const st = JSON.parse(a.saved);
  assert.deepEqual([st.sent, st.said ?? {}], [{}, {}]);
});
test('a deleted account leaves no words behind in the sync state', async () => {
  ahead += 61e3; Date.now = () => realNow() + ahead; sub = 'delete-words';
  const a = device({ p: page('x') }); await signIn(a); await a.sync.sync();
  a.lose = 1; a.docs.p.text = 'private words'; await a.sync.sync(); assert.match(a.saved, /private words/);
  await a.sync.deleteAccount(); assert.doesNotMatch(a.saved, /private words/); assert.ok(a.docs.p, 'the page stays');
});

// ─── Ending a link while people write on its page ───
test('a link ended while the account is behind: a line deleted through the link doesn’t come back', async () => {
  ahead += 3601e3; Date.now = () => realNow() + ahead; sub = 'end-behind';
  const a = device({ p: page(L('top', 'end')) }), b = device();
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await a.sync.share('p'); await a.sync.sync(); await b.sync.sync();
  const noAccount = (u) => { if (u.includes('/api/vault')) throw new TypeError('down'); return false; }; a.hang = b.hang = noAccount;
  a.docs.p.text = L('top', 'half a', 'end'); await a.sync.sync(); await b.sync.sync(); assert.equal(b.docs.p.text, a.docs.p.text);
  a.docs.p.text = L('top', 'new line - 5', 'end'); await a.sync.sync(); // b hasn't seen this when the link ends
  a.hang = b.hang = null; await a.sync.stop('p'); await a.sync.sync();
  b.docs.p.text = L('top', 'half a', 'end', 'from b'); b.sync.reload();
  for (let i = 0; i < 2; i++) { await b.sync.sync(); await a.sync.sync(); }
  assert.equal(b.docs.p.text, L('top', 'new line - 5', 'end', 'from b')); assert.equal(a.docs.p.text, b.docs.p.text);
  const st = JSON.parse(b.saved); assert.deepEqual([st.links, st.rooms, st.left], [{}, {}, {}]);
  const v = st.version; await a.sync.sync(); await b.sync.sync(); assert.equal(JSON.parse(b.saved).version, v, 'and they’re done');
});
test('a link ended while three devices type: nothing is lost, doubled or brought back (random edits)', async () => {
  for (let run = 0; run < 12; run++) {
    ahead += 301e3; Date.now = () => realNow() + ahead; sub = `end-${run}`;
    let seed = 41 + run * 7919; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n, pause = (n) => new Promise((ok) => setTimeout(ok, rnd(n)));
    const names = ['one', 'two', 'three'], a = device({ p: page(L(...names)) }), all = [a, device(), device()];
    await signIn(a); for (const d of all.slice(1)) { await signIn(d); await d.sync.enterKey(a.sync.recoveryKey()); }
    await a.sync.share('p'); for (let i = 0; i < 2; i++) for (const d of all) await d.sync.sync();
    const real = globalThis.fetch; let slow = true;
    globalThis.fetch = async (u, o) => { if (slow) await pause(6); const res = await real(u, o); if (slow) await pause(6); return res; };
    try {
      const type = async (d, i) => {
        const put = async (from, to) => { const x = d.docs.p.text.split('\n'), at = x.indexOf(from); assert.ok(at >= 0, `run ${run}: “${from}” went from under the person typing it`); x.splice(at, 1, ...to); d.docs.p.text = x.join('\n'); if (!rnd(3)) d.sync.sync(); await pause(5); };
        const write = async (word) => { await put(names[i], [names[i], word[0]]); for (let k = 1; k < word.length; k++) await put(word.slice(0, k), [word.slice(0, k + 1)]); };
        const tmp = ['zulu', 'yankee', 'xray'][i], add = ['alpha - 5', 'bravo - 7', 'gamma - 9'][i];
        await write(tmp); await put(tmp, []); await write(add);
      };
      await Promise.all([...all.map(type), pause(90).then(() => a.sync.stop('p'))]);
      slow = false; for (let i = 0; i < 3; i++) for (const d of all) await d.sync.sync();
      for (const d of all) assert.equal(d.docs.p.text, L('one', 'alpha - 5', 'two', 'bravo - 7', 'three', 'gamma - 9'), `run ${run}`);
    } finally { globalThis.fetch = real; }
  }
});
test('with nothing new, a round asks once for the account and once for each link', async () => {
  ahead += 3601e3; Date.now = () => realNow() + ahead; sub = 'one-each'; // links can only be made so often in an hour
  const a = device({ p: page('x'), q: page('y', 'Y') }); await signIn(a); await a.sync.share('p'); await a.sync.share('q'); await a.sync.sync(); await a.sync.sync();
  const real = globalThis.fetch;
  for (const wait of [0, 40]) {
    const asked = []; globalThis.fetch = async (u, o) => { if (String(u).startsWith(`${base}/api/`)) asked.push(`${o.method} ${new URL(u).pathname.split('/')[2]}`); if (String(u).includes('/rooms/')) await new Promise((ok) => setTimeout(ok, wait)); return real(u, o); };
    try { await a.sync.sync(); } finally { globalThis.fetch = real; }
    assert.deepEqual(asked.sort(), ['GET rooms', 'GET rooms', 'GET vault']);
  }
});
