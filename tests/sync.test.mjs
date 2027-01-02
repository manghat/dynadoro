// Merging, live links and account sync: two simulated devices against the real server. `node --test tests/sync.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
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
test('merge: a line in another place on one side and changed on the other is one line, with the change', () => {
  const b = L('root', 'alpha', 'bravo', 'delta');
  for (const [m, t, want] of [
    [L('root', 'alpha - 58', 'bravo', 'delta'), L('root', 'bravo', 'delta', '  alpha'), L('root', 'bravo', 'delta', '  alpha - 58')],
    [L('root', 'bravo', 'delta', 'alpha'), L('root', '✓ alpha', 'bravo', 'delta'), L('root', 'bravo', 'delta', '✓ alpha')],
    [L('alpha', 'root', 'bravo', 'delta'), L('root', 'bravo', 'delta', 'alpha'), null],
  ]) {
    const out = M.mergeText(b, m, t); if (want) assert.equal(out, want);
    for (const w of ['root', 'alpha', 'bravo', 'delta']) assert.equal(out.split(w).length, 2, `${w}: ${out}`);
  }
});
test('merge: a line moved on one side and given a date on the other is one line, with the date', () => {
  const b = L('root', 'alpha - 20', 'bravo', 'delta');
  for (const [m, t, line] of [
    ['alpha - 20', 'alpha - 20 !2027-01-15', 'alpha - 20 !2027-01-15'],
    ['alpha - 20', 'alpha - 20 !20', 'alpha - 20 !20'],
    ['alpha - 20 !by 2027-01-15', 'alpha - 30', 'alpha - 30 !by 2027-01-15'],
  ]) {
    const moved = L('root', 'bravo', 'delta', m), here = L('root', t, 'bravo', 'delta'), want = L('root', 'bravo', 'delta', line);
    assert.equal(M.mergeText(b, moved, here), want); assert.equal(M.mergeText(b, here, moved), want);
  }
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

// ─── Folders ───
const F = (list, at = {}) => ({ list, at });
const vault = (ids, folders, extra = {}) => ({ pages: Object.fromEntries(ids.map((id) => [id, page(id)])), order: ids, settings: { pomo: 25, ...(folders ? { folders } : {}), ...extra } });
const folders = (b, m, t) => M.mergeVault(b, m, t).settings.folders;
test('folders: safe paths, parents listed, one spelling; tidying twice changes nothing', () => {
  const f = M.tidyFolders(F(['Work/Site', '../x', '.git/y', 'work/Other', ''], { b: 'WORK/site', a: 'Cafe\u0301', c: '', d: 7 }));
  assert.deepEqual(f, F(['Work', 'Work/Site', 'x', 'y', 'Work/Other', 'Caf\u00e9'], { a: 'Caf\u00e9', b: 'Work/Site' }));
  assert.deepEqual(M.tidyFolders(f), f);
  assert.deepEqual(M.tidyFolders(null), F([]));
});
test('folders: a move here and a new folder there both land', () => {
  const b = vault(['p', 'q'], F(['A'], { p: 'A' }));
  assert.deepEqual(folders(b, vault(['p', 'q'], F(['A'], { p: 'A', q: 'A' })), vault(['p', 'q'], F(['A', 'B'], { p: 'A' }))), F(['A', 'B'], { p: 'A', q: 'A' }));
});
test('folders: a deleted folder stays deleted, unless a page was put in it meanwhile', () => {
  const b = vault(['p'], F(['A', 'B'])), gone = vault(['p'], F(['B']));
  assert.deepEqual(folders(b, gone, b), F(['B']));
  assert.deepEqual(folders(b, gone, vault(['p'], F(['A', 'B'], { p: 'A' }))), F(['B', 'A'], { p: 'A' }));
});
test('folders: renamed on one device while a page is added to it on the other: neither is lost', () => {
  const b = vault(['p'], F(['A'], { p: 'A' })), r = folders(b, vault(['p'], F(['Z'], { p: 'Z' })), vault(['p', 'q'], F(['A'], { p: 'A', q: 'A' })));
  assert.equal(r.at.p, 'Z'); assert.equal(r.at.q, 'A'); assert.deepEqual([...r.list].sort(), ['A', 'Z']);
});
test('folders: a device that has never had one leaves the other’s alone', () => {
  const t = vault(['p'], F(['A'], { p: 'A' }));
  assert.deepEqual(folders(vault(['p']), vault(['p']), t), t.settings.folders);
  assert.equal(folders(vault(['p']), vault(['p']), vault(['p'])), undefined);
});
test('folders: a page deleted elsewhere takes its place with it', () => {
  const b = vault(['p', 'q'], F(['A'], { p: 'A', q: 'A' })), t = vault(['q'], F(['A'], { q: 'A' }));
  assert.deepEqual(folders(b, b, t), F(['A'], { q: 'A' }));
});
test('folders: merged in either order, three devices settle (random edits)', () => {
  let seed = 11; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n, names = ['A', 'B', 'A/B', 'a', 'C/D', 'B/C'], ids = ['p', 'q', 'r'];
  const any = () => M.tidyFolders(F(names.filter(() => rnd(2)), Object.fromEntries(ids.filter(() => rnd(2)).map((id) => [id, names[rnd(names.length)]]))));
  for (let i = 0; i < 500; i++) {
    const b = vault(ids, any()), m = vault(ids, any()), t = vault(ids, any()), out = M.mergeVault(b, m, t);
    assert.deepEqual(M.tidyFolders(out.settings.folders), out.settings.folders);
    // The other device, with what it had as its base, takes it as it is; then nothing moves any more.
    assert.deepEqual(M.mergeVault(t, t, out).settings.folders, out.settings.folders);
    assert.deepEqual(M.mergeVault(out, out, out).settings.folders, out.settings.folders);
    for (const id of ids) if (M.same(b.settings.folders.at[id], t.settings.folders.at[id])) assert.equal(out.settings.folders.at[id]?.toLowerCase(), m.settings.folders.at[id]?.toLowerCase());
  }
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
const onRedis = process.env.STORE === 'redis', onEdge = process.env.STORE === 'edge';
let createApp, app;
test.before(async () => { ({ createApp } = await import(onEdge ? './edge-server.mjs' : '../server/server.mjs')); });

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
let from = 0;
test.beforeEach(() => { from++; });
test.before(async () => {
  google = createServer(async (req, res) => {
    for await (const _ of req);
    const claims = { aud: 'client', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, sub, email: 'someone@example.com' };
    res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` }));
  });
  await new Promise((ok) => google.listen(0, ok));
  dir = await mkdtemp(join(tmpdir(), 'dyna-'));
  http = createServer();
  // Each test comes from its own address: together they ask more in a minute than one address may.
  http.on('request', (req) => { req.headers['x-forwarded-for'] ??= `test-${from}`; });
  await new Promise((ok) => http.listen(0, ok));
  base = `http://localhost:${http.address().port}`;
  const env = { DATA_DIR: dir, PUBLIC_URL: base, TRUST_PROXY: '1', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_URL: `http://localhost:${google.address().port}/token` };
  if (!onRedis) { app = await createApp(env); return http.on('request', app.handler); }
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
test.after(async () => { http.close(); google.close(); redis?.server.close(); await app?.close?.(); await rm(dir, { recursive: true, force: true }); });

// What the apps' branchPage does (tested against each other in packages/core), enough for these pages.
function cutOut(p, line) {
  const l = p.text.split('\n'), ind = (x) => x.length - x.trimStart().length; if (!l[line]?.trim()) return null;
  let end = line; while (end + 1 < l.length && l[end + 1].trim() && ind(l[end + 1]) > ind(l[line])) end++;
  return { kind: p.kind, name: l[line].trim().replace(/ - .*/, ''), text: l.slice(line, end + 1).map((x) => x.slice(ind(l[line]))).join('\n') };
}
function device(pages = {}, client = C) {
  const d = {
    docs: structuredClone(pages), settings: { pomo: 25, theme: 'dark' }, run: null, notes: [], n: 0, net: true, samples: new Set(), saved: null, hang: null, held: [], lose: 0, // how many writes land without their answer getting here
  };
  const host = {
    pages: () => structuredClone(d.docs), order: () => Object.keys(d.docs),
    extras: () => structuredClone({ settings: d.settings, wins: { day: '', n: 0 }, pomoStreak: 0, run: d.run }),
    apply: (v) => { d.docs = Object.fromEntries(v.order.map((id) => [id, structuredClone(v.pages[id])])); d.settings = { ...v.settings }; d.run = structuredClone(v.run.v); d.applied?.(); },
    page: (id) => (d.docs[id] ? { ...d.docs[id] } : null),
    applyPage: (id, p) => { Object.assign(d.docs[id], p); d.applied?.(); },
    addPage: (p) => { const id = `got${d.n++}${Math.random()}`; d.docs[id] = { ...p }; return id; },
    branch: (id, line) => cutOut(d.docs[id], line), title: (kind, line) => cutOut({ kind, text: line }, 0)?.name ?? '', untouched: (id) => d.samples.has(id), busy: () => false, backup: () => {}, changed: () => {}, note: (t) => d.notes.push(t),
  };
  // `use`: the app on this device replaced by another version, with what it had kept.
  d.use = (c) => { d.sync = c.createSync({ host, server: base, storage: { get: () => d.saved, set: (s) => { d.saved = s; } }, fetch: async (u, o) => {
    if (!d.net) throw new TypeError('offline');
    if (d.flaky?.()) throw new TypeError('never got there');
    if (d.hang?.(String(u), o)) await new Promise((ok, no) => d.held.push({ ok, no })); // no answer, until a test lets go
    const res = await fetch(u, o);
    if (d.lose && o.method === 'PUT' && res.ok) { d.lose--; throw new TypeError('the answer was lost'); }
    return res;
  } }); };
  d.use(client);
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
  else if (onEdge) stored.push(...(await app.stored()).filter(([k]) => /^:(vaults|rooms):/.test(k)).map(([, x]) => x));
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

test('folders: two devices that each have some join up, and one from before folders passes them on', async () => {
  sub = 'person-folders';
  const a = device({ x: page('one', 'One') }), b = device({ y: page('two', 'Two') }), old = device();
  a.settings.folders = F(['Clients'], { x: 'Clients' }); b.settings.folders = F(['Home'], { y: 'Home' });
  await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(a.settings.folders.at, { x: 'Clients', y: 'Home' }); assert.deepEqual(b.settings.folders, a.settings.folders);
  // The device() here is the old app: it keeps settings it doesn't know, and knows nothing of folders.
  await signIn(old); await old.sync.enterKey(a.sync.recoveryKey()); await old.sync.sync();
  old.docs.z = page('three', 'Three'); await old.sync.sync(); await a.sync.sync();
  assert.deepEqual(a.settings.folders.at, { x: 'Clients', y: 'Home' }); assert.equal(a.docs.z.text, 'three');
  // And it's quiet afterwards: nobody writes the same thing back and forth.
  const version = async () => (await (await ask('/api/vault?v=0', JSON.parse(a.saved).account.token)).json()).version;
  await b.sync.sync(); await old.sync.sync(); const v = await version();
  for (let i = 0; i < 3; i++) for (const d of [a, b, old]) await d.sync.sync();
  assert.equal(await version(), v);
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
test('overlap: a due date set here joins with words typed there', () => {
  const p = (text, meta) => ({ kind: 'project', name: 'Launch', text, progress: {}, meta });
  const out = M.mergePage(p('Copy - 2', []), p('Copy - 2', ['due: 2027-02-01']), p('Copy - 3', []));
  assert.deepEqual([out.text, out.meta], ['Copy - 3', ['due: 2027-02-01']]);
});
test('overlap: changes to different parts of one line join', () => {
  const m = M.mergeText;
  assert.equal(m('Write', 'Write the', 'Write - 20'), 'Write the - 20');
  assert.equal(m('Write report - 20', 'Write big report - 20', 'Write report - 30'), 'Write big report - 30');
  assert.equal(m('one two three', 'ONE two three', 'one two THREE'), 'ONE two THREE');
  assert.equal(m('Write - 20', 'Write - 20 !2027-01-15', 'Write - 30'), 'Write - 30 !2027-01-15', 'a date and a new size');
  assert.equal(m('Write - 20', 'Write - 20 !20', 'Write - 30'), 'Write - 30 !20', 'a date still being typed');
  assert.equal(m('Write - 20', 'Write - 20 !every fri', 'Write big - 20'), 'Write big - 20 !every fri');
  assert.equal(m('Write', 'Write !by 2027-01-15', 'Write - 20'), 'Write - 20 !by 2027-01-15');
  assert.equal(m('Write - 20 !2027-01-15', 'Write - 20', '✓ Write - 20 !2027-01-15'), '✓ Write - 20', 'a date taken off');
  assert.equal(m('Write - 20 !2027-01-15', 'Write - 20 !2027-01-16', 'Write - 20 !2027-01-17'), L('Write - 20 !2027-01-16', 'Write - 20 !2027-01-17'), 'two new dates: both kept');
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

// ─── View-only links (docs/SYNC.md) ───
const next = (who) => { ahead += 3601e3; Date.now = () => realNow() + ahead; sub = who; };
const codeOf = (url) => url.split('#p=')[1], see = async (url) => (await C.look(fetch, codeOf(url))).page;
const ended = async (url) => { await assert.rejects(C.look(fetch, codeOf(url)), (e) => e.status === 404); };
const send = (method, path, body, token) => fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
/** Everything the server has stored, as text. */
async function stored() {
  if (onRedis) return [...redis.data].map(([k, x]) => [k, x.v]);
  if (onEdge) return app.stored();
  const out = []; for (const kind of await readdir(dir)) for (const f of (await readdir(join(dir, kind))).filter((n) => n.endsWith('.json'))) out.push([`:${kind}:${f.replace(/\.json$/, '')}`, await readFile(join(dir, kind, f), 'utf8')]);
  return out;
}
const SECRET = L('Sam’s surprise party', '  Book the zeppelin - 20', 'Launch', '  Copy - 30', '    Hero', '    Pricing', '  Build - 60', 'Quarterly numbers - 25');
const secret = () => ({ ...page(SECRET, 'Private notebook'), progress: { 'launch › copy': 2, 'quarterly numbers': 1 }, folded: { launch: true }, meta: ['client: Umbrella'] });
const PRIVATE = /party|zeppelin|launch|build|quarterly|private|notebook|umbrella/i;

test('view-only link: changes arrive, and nobody without the secret can write or end it', async () => {
  next('view-1');
  const a = device({ p: page('Write - 20') }), url = await a.sync.shareView('p'), code = codeOf(url), l = C.readLink(code, 'V');
  assert.deepEqual(await see(url), page('Write - 20'));
  a.docs.p.text = L('✓ Write - 20', 'Email - 10'); await a.sync.sync();
  const got = await C.look(fetch, code, 1); assert.equal(got.page.text, a.docs.p.text); assert.equal((await C.look(fetch, code, got.version)).page, null);

  // Someone with the link and their own client. They have the key, so what they send would open.
  const forged = await C.seal(l.k, page('Send money to Mallory')), at = `/api/views/${l.r}`, body = { data: forged, version: got.version };
  const editable = await device({ q: page('q') }); await editable.sync.share('q'); const theirOwn = editable.sync.linked('q').o;
  const mine = await (await send('POST', '/api/views', { data: forged })).json();
  for (const token of [undefined, l.r, l.k, theirOwn, mine.owner, 'undefined', '']) for (const [m, b] of [['PUT', body], ['DELETE']]) assert.equal((await send(m, at, b, token)).status, 403, `${m} with ${token}`);
  for (const [m, b] of [['PUT', body], ['PUT', { ...body, version: 0 }], ['DELETE'], ['GET']]) assert.equal((await send(m, `/api/rooms/${l.r}`, b)).status, 404, `${m} as if it could be edited`);
  assert.equal((await send('PUT', at, { ...body, owner: 'x', w: l.k })).status, 403);
  assert.deepEqual((await see(url)).text, a.docs.p.text);

  // The secret isn't in the link, in what's stored, or in what the server answers.
  const w = JSON.parse(a.saved).views[l.r].w, plainLink = Buffer.from(code.slice(1), 'base64url').toString();
  assert.ok(w); assert.ok(!plainLink.includes(w)); assert.ok(!(await stored()).some(([, x]) => x.includes(w) || x.includes(l.k)));
  assert.ok(!(await (await send('GET', `${at}?v=0`)).text()).includes('owner'));
  assert.equal(C.readLink(code), null, 'not a link to edit with'); assert.equal(C.readLink('L' + code.slice(1), 'V'), null);
  await assert.rejects(device().sync.join('L' + code.slice(1)), (e) => e.status === 404);
  assert.equal((await send('PUT', at, body, w)).status, 200, 'and the secret is what it takes');
});

test('view-only link of a line: nothing else on the page leaves the device', async () => {
  next('view-line');
  const a = device({ p: secret() }), before = new Set((await stored()).map(([k]) => k)), url = await a.sync.shareView('p', 3), l = C.readLink(codeOf(url), 'V');
  assert.deepEqual(await see(url), { kind: 'plan', name: 'Copy', text: L('Copy - 30', '  Hero', '  Pricing') });
  const edits = [(t) => t.replace('Hero', 'Hero image'), (t) => `Another party\n${t}`, (t) => t.replace('Copy - 30', '✓ Copy - 45'), (t) => t.replace('Build - 60', 'Build it in private - 60'), (t) => t.replace('    Pricing', '    Pricing\n    Footer')];
  for (const f of edits) {
    a.docs.p.text = f(a.docs.p.text); a.sync.follow(); await a.sync.sync();
    const fresh = (await stored()).filter(([k]) => !before.has(k) && !/:(hits|lock):/.test(k)); assert.equal(fresh.length, 1);
    const [[key, record]] = fresh; assert.match(key, /:views:/);
    // The whole of what's in there, not only the parts the app reads.
    const all = JSON.stringify(await C.open(l.k, JSON.parse(record).data)); assert.doesNotMatch(all, PRIVATE); assert.match(all, /Hero/);
  }
  assert.deepEqual(await see(url), { kind: 'plan', name: '✓ Copy', text: L('✓ Copy - 45', '  Hero image', '  Pricing', '  Footer') });
  assert.doesNotMatch(url + Buffer.from(codeOf(url).slice(1), 'base64url'), PRIVATE);
});

test('view-only and editable links on one page: separate keys, and ending one leaves the other', async () => {
  next('view-both');
  const a = device({ p: secret() }), b = device(), edit = await a.sync.share('p'), whole = await a.sync.shareView('p'), line = await a.sync.shareView('p', 3);
  const E = C.readLink(codeOf(edit)), W = C.readLink(codeOf(whole), 'V'), N = C.readLink(codeOf(line), 'V');
  assert.equal(new Set([E.k, W.k, N.k]).size, 3); assert.equal(new Set([E.r, W.r, N.r]).size, 3);
  const room = (await (await send('GET', `/api/rooms/${E.r}?v=0`)).json()).data, views = (await (await send('GET', `/api/views/${W.r}?v=0`)).json()).data;
  for (const [k, data] of [[N.k, room], [N.k, views], [W.k, room]]) await assert.rejects(C.open(k, data), (e) => e.wrongKey);
  // Someone editing through the other link: viewers see it once the sharer's device has it.
  const id = await b.sync.join(codeOf(edit)); b.docs[id].text = b.docs[id].text.replace('Hero', 'Hero, from b'); await b.sync.sync(); await a.sync.sync(); await a.sync.sync();
  assert.match((await see(line)).text, /from b/); assert.match((await see(whole)).text, /from b/);
  await a.sync.stopView(a.sync.viewOf('p')); await ended(whole); assert.ok(await see(line)); await b.sync.sync(); assert.equal(b.notes.length, 0);
  await a.sync.stop('p'); assert.ok(await see(line)); a.docs.p.text = a.docs.p.text.replace('Pricing', 'Prices'); await a.sync.sync(); assert.match((await see(line)).text, /Prices/);
  const again = await a.sync.share('p'); await a.sync.stopView(a.sync.viewOf('p', 3)); await ended(line);
  const c = device(); assert.ok(await c.sync.join(codeOf(again)), 'the editable link lives on');
});

test('following a shared line: where it goes, and when it’s taken for gone', () => {
  const at = (before, after, i, here) => C.track(L(...before), L(...after), i, here);
  assert.equal(at(['a', 'Copy - 3', 'b'], ['a', '✓ Copy - 4', 'b'], 1), 1, 'ticked, new number');
  assert.equal(at(['a', 'Copy', 'b'], ['new', 'a', 'Copy', 'b'], 1), 2);
  assert.equal(at(['a', 'Copy', '  x', 'b'], ['a', 'b', '  Copy', '    x'], 1), 2, 'moved and indented');
  assert.equal(at(['a', 'Copy', 'b'], ['a', 'b'], 1, true), -1, 'deleted');
  assert.equal(at(['Write intro', 'b'], ['Zebra', 'b'], 0, true), 0, 'typed over here'); assert.equal(at(['Write intro', 'b'], ['Zebra', 'b'], 0, false), -1, 'replaced from elsewhere');
  assert.equal(at(['a', 'Write intro', 'b'], ['a', 'Write outro', 'more', 'b'], 1, false), -1, 'only alike');
  // Two lines with one name.
  const two = ['Email', '  to Ann', 'Email', '  to Bob'];
  assert.equal(at(two, ['Email', '  to Bob'], 0, true), -1); assert.equal(at(two, ['Email', '  to Bob'], 2, true), 0); assert.equal(at(two, ['Email', '  to Ann'], 0, true), 0);
  assert.equal(at(two, ['Email', '  to Bob', 'Email', '  to Ann'], 0, true), 2, 'swapped');
  assert.equal(at(['Email', '  to Ann'], two.slice(2).concat('Email', '  to Ann'), 0, true), 2, 'another put above it');
  assert.equal(at(two, ['Email', '  to Ann', '  and Cat', 'Email', '  to Bob'], 0, false), 0); assert.equal(at(two, ['Email', '  to Ann', '  and Cat', 'Email', '  to Bob'], 2, false), 3);
  assert.equal(at(['Email', 'Emai'], ['Email', 'Email'], 0, true), 0, 'typing the same name lower down');
  assert.equal(at(['Notes', '  mine', 'x'], ['x', 'Notes', '  other'], 0, false), -1, 'the same name over other lines');
});

test('following a shared line: random edits never show another branch', () => {
  let seed = 23; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n; let kept = 0;
  for (let round = 0; round < 3000; round++) {
    // Every branch has its number on each line under it, and the names repeat.
    const make = (n) => [['Email', 'Call', 'Email Bob'][rnd(3)], ...Array.from({ length: 1 + rnd(2) }, (_, i) => `  child ${n}.${i}`)];
    let all = Array.from({ length: 2 + rnd(4) }, (_, n) => ({ n, l: make(n) })); const mine = all[rnd(all.length)];
    const text = () => all.flatMap((b) => b.l).join('\n'), index = () => { let i = 0; for (const b of all) { if (b === mine) return i; i += b.l.length; } return -1; };
    const before = text(), i = index(), how = rnd(5), other = rnd(all.length), here = !rnd(2);
    if (how === 0) all.splice(other, 1); else if (how === 1) all.splice(other, 0, { n: 90 + round, l: make(90) }); else if (how === 2) all.unshift(...all.splice(other, 1));
    else if (how === 3) all[other].l.push('  child new'); else all[other].l[0] = `✓ ${all[other].l[0]}`;
    const to = C.track(before, text(), i, here), want = index();
    if (to >= 0) { assert.equal(to, want, JSON.stringify({ before, after: text(), i, how })); kept++; } else assert.ok(want < 0 || how !== 3, JSON.stringify({ before, after: text(), i, how }));
  }
  assert.ok(kept > 2200, `${kept} followed`);
});

test('a shared line renamed, moved, deleted: the link follows, waits for an undo, then ends', async () => {
  next('view-gone');
  const a = device({ p: secret() }), url = await a.sync.shareView('p', 3), edit = async (f) => { a.docs.p.text = f(a.docs.p.text); a.sync.follow(); await a.sync.sync(); };
  for (const t of ['W', 'Wo', 'Words']) await edit((x) => x.split('\n').map((l, i) => (i === 3 ? `  ${t}` : l)).join('\n'));
  assert.equal((await see(url)).text, L('Words', '  Hero', '  Pricing')); assert.ok(a.sync.viewOf('p', 3));
  const whole = a.docs.p.text, without = L(...whole.split('\n').filter((_, i) => i < 3 || i > 5));
  await edit(() => without); assert.match((await see(url)).text, /Hero/, 'as it was');
  await edit((x) => x + L('', 'Words', '  about the party')); assert.doesNotMatch((await see(url)).text, PRIVATE, 'a new line with its name isn’t it');
  await edit(() => L(without, 'Words', '  Hero', '  Pricing', '  Pasted')); assert.doesNotMatch((await see(url)).text, /Pasted/);
  await edit(() => whole); await edit((x) => x.replace('Hero', 'Hero 2')); assert.match((await see(url)).text, /Hero 2/, 'undone');
  await edit((x) => x.split('\n').filter((_, i) => i < 3 || i > 5).join('\n')); ahead += 61e3; await a.sync.sync(); await ended(url);
  assert.deepEqual(a.notes, ['The line you shared is gone, so its view-only link has ended.']); assert.doesNotMatch(a.saved, /Hero/);
  const other = await a.sync.shareView('p'); delete a.docs.p; await a.sync.sync(); await ended(other);
});

test('view-only links on your other devices: any can publish and end one, whoever is offline', async () => {
  next('view-devices');
  const a = device({ p: secret() }), b = device(); await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey());
  const url = await a.sync.shareView('p', 3); await a.sync.sync(); await b.sync.sync();
  assert.ok(b.sync.viewOf('p', 3)); assert.equal(Object.keys(b.settings).filter((k) => k.startsWith('link.')).length, 0, 'the app isn’t told');
  a.net = false; for (const [x, y] of [['Hero', 'Hero by b'], ['  Copy - 30', '  Wholly renamed']]) { b.docs.p.text = b.docs.p.text.replace(x, y); b.sync.follow(); } await b.sync.sync(); assert.equal((await see(url)).text, L('Wholly renamed', '  Hero by b', '  Pricing'));
  // It wakes with older words, and doesn't put them back.
  a.net = true; a.sync.reload(); const v = (await C.look(fetch, codeOf(url))).version; await a.sync.sync(); await a.sync.sync(); await b.sync.sync();
  assert.equal((await C.look(fetch, codeOf(url))).version, v); assert.ok(a.sync.viewOf('p', 3), 'it knows the line by its new name');
  a.docs.p.text = a.docs.p.text.replace('Pricing', 'Prices by a'); a.sync.follow(); await a.sync.sync(); assert.match((await see(url)).text, /Hero by b\n {2}Prices by a/);
  await b.sync.sync(); const quiet = [JSON.parse(a.saved).version, JSON.parse(b.saved).version]; for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); } assert.deepEqual([JSON.parse(a.saved).version, JSON.parse(b.saved).version], [Math.max(...quiet), Math.max(...quiet)], 'and they’re done');
  await b.sync.stopView(b.sync.viewOf('p', 3)); await ended(url); await b.sync.sync(); await a.sync.sync(); assert.equal(a.sync.viewOf('p', 3), null); assert.deepEqual(a.notes, []);
  await a.sync.sync(); await b.sync.sync(); assert.equal(b.sync.viewOf('p', 3), null, 'nor does it come back');
  const last = await a.sync.shareView('p'); await a.sync.sync(); await a.sync.signOut(); assert.equal(a.sync.active(), false); await b.sync.sync(); b.docs.p.text += '\nstill going'; await b.sync.sync(); assert.match((await see(last)).text, /still going/);
});

test('a view-only link outlives an older app writing the account', async () => {
  next('view-old');
  const a = device({ p: page(L('x', 'Copy', '  Hero')) }); await signIn(a); const url = await a.sync.shareView('p', 1); await a.sync.sync();
  const acc = a.sync.account(), key = JSON.parse(a.saved).account.key, r = a.sync.viewOf('p', 1);
  // What 2.9.4 writes back: the parts it knows, with every setting it was given.
  const old = async (f) => { const got = await (await ask('/api/vault?v=0', acc.token)).json(), v = await C.open(key, got.data); const { pages, order, settings, links, wins, pomoStreak, run } = v; const now = { pages, order, settings, links, wins, pomoStreak, run }; f(now); assert.equal((await send('PUT', '/api/vault', { data: await C.seal(key, now), version: got.version }, acc.token)).status, 200); };
  await old((v) => { assert.ok(v.settings[`link.${r}`]); v.pages.p.text = v.pages.p.text.replace('Hero', 'Hero, old app'); });
  await a.sync.sync(); assert.match((await see(url)).text, /old app/);
  // One that was put back from a newer version doesn't have it among its settings, and leaves it out.
  await old((v) => { v.settings = Object.fromEntries(Object.entries(v.settings).filter(([k]) => !k.startsWith('link.'))); });
  await a.sync.sync(); assert.ok(a.sync.viewOf('p', 1)); const v = JSON.parse(a.saved).version; await a.sync.sync(); assert.equal(JSON.parse(a.saved).version, v);
  // And a device that updates from 2.9.4 finds its links where that kept them.
  const st = JSON.parse(a.saved); for (const k of ['views', 'on', 'at', 'lost', 'had', 'put']) delete st[k];
  const b = device(a.docs); b.saved = JSON.stringify(st); b.sync.reload(); assert.ok(b.sync.viewOf('p') === null); await b.sync.sync(); assert.equal(b.sync.viewOf('p', 1), r);
  await b.sync.stopView(r); await ended(url);
});

test('a view-only link: answers lost, two writing at once, and one that stays alive by being looked at', async () => {
  next('view-lost');
  const a = device({ p: page('one') }), url = await a.sync.shareView('p'); a.lose = 1; a.docs.p.text = 'two'; await a.sync.sync(); a.docs.p.text = 'three'; await a.sync.sync(); assert.equal((await see(url)).text, 'three');
  const w = JSON.parse(a.saved).views[a.sync.viewOf('p')], v = (await C.look(fetch, codeOf(url))).version;
  await send('PUT', `/api/views/${w.r}`, { data: await C.seal(w.k, page('from my phone')), version: v }, w.w);
  a.docs.p.text = 'four'; await a.sync.sync(); assert.equal((await see(url)).text, 'four');
  const real = globalThis.fetch, asked = []; globalThis.fetch = (u, o) => { if (String(u).startsWith(`${base}/api/`)) asked.push(`${o?.method} ${new URL(u).pathname.split('/')[2]}`); return real(u, o); };
  try { await a.sync.sync(); assert.deepEqual(asked, [], 'nothing new, nothing asked'); ahead += 25 * 3600e3; await a.sync.sync(); assert.deepEqual(asked, ['GET views']); } finally { globalThis.fetch = real; }
  // Not one of the sharer's devices for a month, and nobody reading.
  ahead += 31 * 864e5; await ended(url); a.docs.p.text = 'five'; await a.sync.sync(); assert.equal(a.sync.viewOf('p'), null); assert.deepEqual(a.notes, ['A view-only link of yours has ended.']);
});

test('a server from before view-only links: none is made, rather than one anyone can edit', async () => {
  next('view-older-server');
  const a = device({ p: page('x') }), real = globalThis.fetch; globalThis.fetch = (u, o) => real(String(u).replace('/api/views', '/api/nothing'), o);
  try { await assert.rejects(a.sync.shareView('p'), (e) => e.status === 404); } finally { globalThis.fetch = real; }
  assert.equal(a.sync.viewOf('p'), null); assert.equal(a.sync.active(), false);
});

test('view-only links on Redis: few commands', { skip: !onRedis }, async () => {
  next('view-redis');
  const a = device({ p: page('x') }), url = await a.sync.shareView('p'), l = C.readLink(codeOf(url), 'V'), w = JSON.parse(a.saved).views[l.r].w, spent = async (f) => { redis.log.length = 0; await f(); return redis.log.map((c) => c[0]).filter((c) => c !== 'PEXPIRE'); };
  assert.deepEqual(await spent(() => ask(`/api/views/${l.r}?v=1`)), ['GETRANGE']);
  const data = await C.seal(l.k, page('y')); assert.deepEqual(await spent(() => send('PUT', `/api/views/${l.r}`, { data, version: 1 }, w)), ['GETRANGE', 'EVAL']);
  assert.deepEqual(await spent(() => send('PUT', `/api/views/${l.r}`, { data, version: 2 })), ['GETRANGE'], 'refused before anything is written');
});

test('the line you have open stays on your device', async () => {
  next('open-line'); const open = { ...page('Dev\n  one\nNotes\n  a'), zoom: null }, a = device({ p: open }); await signIn(a); await a.sync.sync();
  const b = device(), puts = async () => (await (await ask(`/api/vault?v=0`, JSON.parse(b.saved).account.token)).json()).version;
  await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await b.sync.sync(); assert.equal(b.docs.p.text, open.text);
  const was = await puts(); a.docs.p.zoom = 'notes'; await a.sync.sync(); assert.equal(await puts(), was, 'opening a line sends nothing');
  a.docs.p.text += '\n  b'; await a.sync.sync(); await b.sync.sync(); assert.match(b.docs.p.text, /b$/); assert.equal(b.docs.p.zoom ?? null, null, 'nor does it go along with an edit');
});

// ─── Editing one line together (docs/SYNC.md) ───
/** The client as Macs on that version have it, or null where the tag isn't (a shallow clone). */
const oldOnes = new Map(), OLD = process.env.OLD?.split(',') ?? ['v2.9.4', 'v2.10', 'v2.12', 'v2.16'], AT = { 'v2.12': '07a4f2a' };
test.after(async () => { for (const x of oldOnes.values()) if (x) await rm(x.at, { recursive: true, force: true }); });
async function oldClient(tag) {
  if (!oldOnes.has(tag)) {
    const at = await mkdtemp(join(tmpdir(), 'dyna-old-'));
    try { for (const f of ['client.js', 'merge.js']) await writeFile(join(at, f), execFileSync('git', ['show', `${AT[tag] ?? tag}:web/sync/${f}`], { cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'ignore'] })); oldOnes.set(tag, { at, client: require(join(at, 'client.js')) }); }
    catch { await rm(at, { recursive: true, force: true }); oldOnes.set(tag, null); }
  }
  return oldOnes.get(tag)?.client ?? null;
}
const depth = (x) => x.length - x.trimStart().length;
/** Where the shared line is, by the word in it that nobody changes. */
const endOf = (l, i) => { let e = i; for (let n = i + 1; n < l.length; n++) { if (!l[n].trim()) continue; if (depth(l[n]) <= depth(l[i])) break; e = n; } return e; };
const tidy = (t) => t.replace(/^\s*\n|\n\s*$/g, '').split('\n').map((x) => (x.trim() ? x : '')).join('\n');

const seenPauses = [], madeTwice = [];
async function randomEdits(seed, { old = [], account = true, whole = false, reader = '', guests = 2, steps = 26, asPage = false } = {}) {
  const start = seed; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n, say = `seed ${start} ${JSON.stringify({ old, account, whole, reader, guests })}`;
  const word = () => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz'[rnd(26)]).join('');
  next(`both-${start}-${old}-${whole}-${account}-${reader}`);
  const outside = new Set(), inside = new Set(), gone = new Set(), by = new Map(), fresh = (set, who) => { const w = word(); set.add(w); by.set(w, who); return w; };
  const o1 = device(), owners = [o1]; const O = (w) => fresh(outside, w), I = (w) => fresh(inside, w), root = `root${word()}`;
  o1.docs.p = page(L(O(o1), `  ${O(o1)} - 5`, O(o1), `  ${root} - 10`, `    ${I(o1)}`, `    ${I(o1)} - 5`, `  ${O(o1)}`, O(o1)), `private${word()}`);
  if (asPage) { outside.clear(); inside.clear(); o1.docs.p = page(L(`${root} - 10`, `  ${I(o1)}`, `  ${I(o1)} - 5`), 'x'); }
  if (account) {
    await signIn(o1); const o2 = device(); owners.push(o2); for (const v of old) owners.push(device({}, await oldClient(v)));
    for (const d of owners.slice(1)) { await signIn(d); await d.sync.enterKey(o1.sync.recoveryKey()); }
  }
  const pageUrl = whole ? await o1.sync.share('p') : null; if (whole) await o1.sync.sync();
  const code = codeOf(asPage ? await o1.sync.share('p') : await o1.sync.shareLine('p', 3)); await o1.sync.sync();
  for (const d of owners) await d.sync.sync();
  sub = `guest-${start}-${old}-${whole}-${account}-${reader}`; const g1 = device(), id = await g1.sync.join(code), others = [g1];
  if (guests > 1) { await signIn(g1); const g2 = device(); others.push(g2); await signIn(g2); await g2.sync.enterKey(g1.sync.recoveryKey()); }
  // Someone with the link to the whole page, who may see all of it and doesn't know where the line ends.
  const r1 = reader ? device({}, reader === 'new' ? C : await oldClient(reader)) : null, rid = r1 && await r1.sync.join(codeOf(pageUrl)), pagers = [...owners, ...(r1 ? [r1] : [])];
  const all = [...pagers, ...others], docOf = (d) => d.docs[d === r1 ? rid : owners.includes(d) ? 'p' : id];
  // Older versions can double a line by themselves when they merge a page, shared or not: up to 2.10 any line that moved,
  // 2.11 one that got a date too. 2.12 doesn't. Whoever has it
  // twice first made it: if that's one of those, it isn't the link's doing.
  const theirsTwice = new Set(), twice = new Set(), older = new Set([...owners.slice(2), ...(r1 && reader === 'v2.10' ? [r1] : [])]);
  const count = (d) => { const t = docOf(d)?.text ?? ''; for (const w of [...by.keys(), root]) if (!twice.has(w) && t.split(w).length > 2) { twice.add(w); if (older.has(d)) theirsTwice.add(w); } };
  for (const d of all) d.applied = () => count(d);
  // The owner looks at what's under a paused line, puts it right, and goes on.
  let resumed = 0;
  const pausedAt = (d) => { const t = docOf(d)?.text.split('\n') ?? []; return t.findIndex((x, i) => x.includes(root) && d.sync.pausedLine?.('p', i)); };
  const look = async (d) => {
    const at = pausedAt(d); if (at < 0 || !d.sync.pausedLine('p', at).here) return false; const l = docOf(d).text.split('\n'), end = endOf(l, at), has = (x, set) => [...set].some((w) => x.includes(w)), pad = ' '.repeat(depth(l[at]));
    // What's private goes out, what was meant for inside goes back, and a second copy an older app made goes.
    const seen = new Set(), once = (x) => { const w = /[a-z]{8,}/.exec(x)?.[0]; if (!w || !theirsTwice.has(w)) return true; if (seen.has(w)) return false; seen.add(w); return true; };
    const own = l.slice(at + 1, end + 1).filter((x) => !has(x, outside) && !x.includes(root)).filter(once), strays = l.slice(at + 1, end + 1).filter((x) => has(x, outside)).map((x) => x.trim()), rest = [...l.slice(0, at), ...l.slice(end + 1)].filter((x) => !x.includes(root));
    const back = rest.filter((x) => has(x, inside)).filter(once).map((x) => `${pad}  ${x.trim()}`), n = l.slice(0, at).filter((x) => !has(x, inside) && !x.includes(root)).length, kept = rest.filter((x) => !has(x, inside)), all = [...strays, ...kept.slice(0, n)].filter(once);
    // Where a second copy went, what was under it mustn't end up under the shared line.
    const below = kept.slice(n).filter(once); for (let i = 0; i < below.length && (!below[i].trim() || depth(below[i]) > depth(l[at])); i++) below[i] = below[i].trim() && pad + below[i].trim();
    docOf(d).text = [...all, l[at], ...own, ...back, ...below].join('\n'); d.sync.follow();
    const now = docOf(d).text.split('\n').findIndex((x) => x.includes(root)), r = d.sync.lineOf('p', now); trace('looked'); if (!r) return false; try { await d.sync.resumeLine(r); resumed++; } catch {} trace('resumed'); return true;
  };
  const room = C.readLink(code), spied = async () => { const x = onRedis ? redis.data.get([...redis.data.keys()].find((k) => k.endsWith(`:rooms:${room.r}`))).v : onEdge ? (await app.stored()).find(([k]) => k === `:rooms:${room.r}`)[1] : await readFile(join(dir, 'rooms', `${room.r}.json`), 'utf8'); const t = JSON.stringify(await C.open(room.k, JSON.parse(x).data)); for (const w of [...outside, 'private']) assert.ok(!t.includes(w), `${say}: “${w}” is in the room: ${t}`); };
  // Whose the dates on a line are: someone who sees it, often not whoever wrote it.
  const dated = new Map(), dater = (w) => { const who = outside.has(w) ? pagers : all; return who[[...w].reduce((n, c) => n + c.charCodeAt(0), 0) % who.length]; };
  let wild = true; for (const d of all) d.flaky = () => wild && !rnd(9);
  const edit = (d) => {
    const doc = docOf(d); if (!doc) return; const mine = pagers.includes(d), l = doc.text.split('\n'), at = l.findIndex((x) => x.includes(root)), end = at < 0 ? -1 : endOf(l, at), how = asPage ? 4 + rnd(10) : rnd(14);
    const put = () => { doc.text = l.join('\n'); if (d.sync.follow) d.sync.follow(); };
    const wordIn = (x) => /[a-z]{8,}/.exec(x)?.[0];
    if (mine && how < 3) { // outside the line
      const spots = l.flatMap((_, i) => (i <= at || i > end + 1 || at < 0 ? [i] : [])), i = spots[rnd(spots.length)];
      if (i === at || !l[i]?.trim() || how) { const after = rnd(2) ? end + 1 : l.length, deep = i > end ? (after === end + 1 ? rnd(2) * depth(l[at]) : 0) : i > 0 && i <= at ? Math.min(depth(l[i]), depth(l[i - 1]) + 2) : 0; l.splice(i > end ? after : i, 0, ' '.repeat(deep) + O(d)); return put(); }
      const w = wordIn(l[i]); if (w && outside.has(w) && (i + 1 >= l.length || depth(l[i + 1]) <= depth(l[i]))) { gone.add(w); l.splice(i, 1); } return put();
    }
    if (at < 0) return;
    if (mine && how === 3) { // the line moves, with what's under it
      const block = l.splice(at, end - at + 1); const tops = l.flatMap((x, i) => (x.trim() && !depth(x) ? [i] : [])), to = rnd(2) ? l.length : tops[rnd(tops.length)] ?? l.length, cut = depth(block[0]);
      l.splice(to, 0, ...block.map((x) => x.slice(Math.min(cut, depth(x))))); return put();
    }
    if (how > 11) { // a date on a line, the shared one too, set, changed or taken off; each line's dates are one device's, its size another's
      const spots = l.flatMap((x, i) => { const w = wordIn(x); return w && dater(w) === d ? [i] : []; }), i = spots[rnd(spots.length)]; if (i === undefined) return;
      const w = wordIn(l[i]), day = `2027-0${rnd(9) + 1}-1${rnd(10)}`, date = ['', ` !${day}`, ` !by ${day}`, ' !every fri', ' !20', ` !${day} !by 2028-01-01`][rnd(6)];
      l[i] = l[i].replace(/ !.*$/, '') + date; dated.set(w, date); return put();
    }
    const i = at + 1 + rnd(end - at + 1), base = depth(l[at]);
    if (how < 8) { l.splice(i, 0, ' '.repeat(mine || asPage || rnd(4) ? base + 2 : base) + I(d) + (rnd(2) ? ' - 5' : '')); return put(); }
    const n = at + 1 + rnd(Math.max(1, end - at)); if (n > end || !l[n].trim()) return; const w = wordIn(l[n]);
    if (how === 8 && (n === end || depth(l[n + 1]) <= depth(l[n]))) { gone.add(w); l.splice(n, 1); }
    else if (how === 9 && by.get(w) === d) l[n] = l[n].replace(/^(.*?)(?: - \d+)?( !.*)?$/, (_, a, b = '') => `${a} - ${rnd(90) + 1}${b}`);
    else if (how === 10 && !/✓/.test(l[n])) l[n] = l[n].replace(/\S/, (c) => `✓ ${c}`);
    else if (how === 11 && !mine) l.push('');
    put();
  };
  // TRACE=1 SEED=… RUNS=1 writes down every change to every copy.
  if (process.env.TRACE) console.log(`RUN ${say}`);
  const logged = all.map(() => ''); function trace(what) { if (process.env.TRACE) all.forEach((d, i) => { const t = docOf(d)?.text ?? ''; if (t !== logged[i]) console.log(`${what} · ${i}${pausedAt(d) >= 0 ? ' paused' : ''}: ${t.split('\n').join(' | ')}`); logged[i] = t; }); }
  const spy = process.env.TRACE && setInterval(() => trace('sync'), 0);
  const work = [];
  for (let k = 0; k < steps; k++) {
    const d = all[rnd(all.length)]; trace('sync'); edit(d); trace(`edit ${k}`);
    if (!rnd(6)) { const x = all[rnd(all.length)]; x.net = !x.net; }
    if (!rnd(7)) all[rnd(all.length)].lose = 1;
    if (!rnd(9)) all[rnd(all.length)].sync.reload();
    if (rnd(3)) work.push(d.sync.sync()); if (!rnd(2)) work.push(all[rnd(all.length)].sync.sync());
    if (!rnd(3)) await Promise.all(work.splice(0)); else await new Promise((ok) => setTimeout(ok, rnd(8)));
    if (!rnd(8)) await spied();
    if (old.length || reader) { const o = owners[rnd(2) % owners.length]; if (!rnd(3) && pausedAt(o) >= 0) await look(o); }
  }
  wild = false; for (const d of all) { d.net = true; d.lose = 0; } await Promise.all(work); clearInterval(spy); trace('sync');
  const settled = async () => { for (let k = 0; k < 7; k++) { for (const d of all) { await d.sync.sync(); trace(`end ${k}`); } ahead += 21e3; } };
  await settled(); await spied();
  if (rnd(2)) for (const d of owners.slice(2)) { d.use(C); older.delete(d); trace('updated'); } // or they stay as they are, and do nothing
  for (let k = 0; k < 3 && owners.some((d) => pausedAt(d) >= 0); k++) { for (const d of owners.slice(0, 2)) if (await look(d)) break; await settled(); await spied(); }
  const pauses = all.flatMap((d) => d.notes).filter((x) => /paused/.test(x)).length; seenPauses.push(pauses, resumed); madeTwice.push(theirsTwice.size);
  if (!old.length && !reader) assert.equal(pauses, 0, `nothing to pause for: ${say}`);
  assert.ok(!owners.some((d) => pausedAt(d) >= 0), `it goes on: ${say}`);
  const text = o1.docs.p.text, l = text.split('\n'), at = l.findIndex((x) => x.includes(root)), dump = () => `${say}\n${all.map((d, i) => `── ${i}\n${docOf(d)?.text}`).join('\n')}`;
  for (const d of owners) assert.equal(d.docs.p.text, text, `the owner's devices agree: ${dump()}`);
  for (const d of others) assert.equal(docOf(d).text, docOf(g1).text, `the other person's devices agree: ${dump()}`);
  assert.ok(at >= 0, `the line is there: ${dump()}`);
  const shared = l.slice(at, endOf(l, at) + 1).map((x) => x.slice(Math.min(depth(x), depth(l[at])))).join('\n');
  assert.equal(tidy(docOf(g1).text), tidy(shared), `both sides have the same: ${dump()}`);
  // A line someone deleted while two others each changed it can come back as both (as with a link to a whole page).
  for (const w of [...outside, ...inside, root]) {
    const n = text.split(w).length - 1; if (n === 2 && gone.has(w) && process.env.ALL) console.log(`TWICE ${say}`);
    assert.ok(n === 1 || ((gone.has(w) || theirsTwice.has(w)) && (n <= 2 || theirsTwice.has(w)) && (n || gone.has(w))), `“${w}” is there ${n} times${gone.has(w) ? ' (deleted)' : ''}: ${dump()}`);
    // Someone with the whole page wrote it, or it was deleted and their change brought it back: it may be beside the line.
    if (!outside.has(w) && r1 && (by.get(w) === r1 || gone.has(w))) assert.ok(docOf(g1).text.split(w).length - 1 <= n, `“${w}” is only with the other person: ${dump()}`);
    else if (!outside.has(w)) assert.equal(docOf(g1).text.split(w).length - 1, n, `“${w}” on both sides: ${dump()}`); else for (const d of others) assert.ok(!d.saved.includes(w) && !JSON.stringify(d.docs).includes(w), `“${w}” reached the other person: ${dump()}`);
  }
  // With nothing older about and nothing put right by hand, each line has the dates it was last given.
  if (!old.length && !reader) for (const [w, date] of dated) if (!gone.has(w)) assert.equal(/ !.*$/.exec(l.find((x) => x.includes(w)))?.[0] ?? '', date, `the dates of “${w}”: ${dump()}`);
  await spied(); for (const d of others) assert.ok(!/private/.test(JSON.stringify(d.docs) + d.saved), say);
  const versionsOf = (d) => { const s = d.saved && JSON.parse(d.saved); return [s?.version, Object.fromEntries(Object.entries(s?.rooms || {}).map(([k, v]) => [k, v.version])), docOf(d).text]; };
  const was = all.map(versionsOf); for (const d of all) await d.sync.sync();
  assert.deepEqual(all.map(versionsOf), was, `and they're done: ${say}`);
}
const RUNS = +process.env.RUNS || 12, FROM = +process.env.SEED || 1000;
for (const [what, o] of Object.entries({ ...(process.env.ASPAGE ? { 'BASELINE': { asPage: true }, 'OLDBASE': { asPage: true, old: ['v2.9.4'] } } : {}),
  'two devices each': {}, ...Object.fromEntries(OLD.map((v) => [`and a Mac on ${v.slice(1)}`, { old: [v] }])), 'and two older Macs': { old: ['v2.9.4', 'v2.10'] },
  'without accounts': { account: false, guests: 1 }, 'on a page that’s shared too': { whole: true }, 'on a shared page without an account': { whole: true, account: false, guests: 1 },
  'on a page someone else edits': { whole: true, reader: 'new' }, 'on a page someone edits in 2.10': { whole: true, reader: 'v2.10' }, 'on a shared page, and a Mac on 2.10': { whole: true, old: ['v2.10'] },
})) test(`a line edited together, ${what}: nothing lost, doubled or shown (random edits)`, async (t) => {
  for (const v of [...(o.old ?? []), ...(o.reader && o.reader !== 'new' ? [o.reader] : [])]) if (!(await oldClient(v))) return t.skip(`the tag ${v} isn’t here`);
  const failed = []; seenPauses.length = madeTwice.length = 0; for (let i = 0; i < RUNS; i++) await randomEdits(FROM + i * 7919, o).catch((e) => failed.push(e));
  if (process.env.ALL) { failed.forEach((e) => console.log('ALL ' + e.message.split('\n')[0].slice(0, 300))); console.log(`RESULT ${what}: ${RUNS - failed.length}/${RUNS}, paused in ${seenPauses.filter((n, i) => !(i % 2) && n).length}, resumed ${seenPauses.filter((_, i) => i % 2).reduce((a, b) => a + b, 0)}, doubled by the older app itself in ${madeTwice.filter(Boolean).length}`); }
  if (failed.length) assert.fail(`${failed.length} of ${RUNS} runs failed. The first: ${failed[0].stack}`);
});
// ─── Case by case ───
const bullet = () => page(L('Sam’s surprise party', 'Launch', '  Copy - 30', '    Hero', '    Pricing', '  Build - 60', 'Quarterly numbers - 25'), 'Private notebook');
const under1 = (d) => { const l = d.docs.p.text.split('\n'), i = l.findIndex((x) => /Hero/.test(x)) - 1; return l.slice(i, endOf(l, i) + 1).map((x) => x.slice(depth(l[i]))).join('\n'); };
const settle = async (...ds) => { for (let i = 0; i < 4; i++) for (const d of ds) await d.sync.sync(); };
const change = async (d, id, f) => { d.docs[id].text = f(d.docs[id].text); d.sync.follow(); await d.sync.sync(); };
/** The owner with two devices (or one and no account), someone else, and the page's "Copy" edited together. */
async function together(who, account = true) {
  next(who); const a = device({ p: bullet() }), b = account ? device() : null;
  if (account) { await signIn(a); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); }
  const url = await a.sync.shareLine('p', 2); await settle(...[a, b].filter(Boolean));
  const g = device(), id = await g.sync.join(codeOf(url)); return { a, b, g, id, url };
}
for (const account of [true, false]) test(`a line edited together, ${account ? 'in an account' : 'without one'}: renamed, ticked, moved, indented, emptied, by either side`, async () => {
  const { a, b, g, id, url } = await together(`both-cases-${account}`, account), all = [a, b, g].filter(Boolean);
  assert.deepEqual(g.docs[id], { kind: 'plan', name: 'Copy', text: L('Copy - 30', '  Hero', '  Pricing') }); assert.equal(await a.sync.shareLine('p', 2), url, 'one link to a line');
  await change(a, 'p', (t) => t.replace('Copy - 30', '✓ Words - 45')); await change(g, id, (t) => t.replace('  Pricing', '  Prices\n  Footer')); await settle(...all);
  assert.equal(g.docs[id].text, L('✓ Words - 45', '  Hero', '  Prices', '  Footer')); assert.equal(under1(a), g.docs[id].text);
  // Moved to the top level and the end of the page, while the other person writes in it.
  g.docs[id].text = g.docs[id].text.replace('Hero', 'Hero by g');
  await change(a, 'p', () => L('Sam’s surprise party', 'Launch', '  Build - 60', 'Quarterly numbers - 25', '✓ Words - 45', '  Hero', '  Prices', '  Footer')); await settle(...all);
  assert.equal(a.docs.p.text, L('Sam’s surprise party', 'Launch', '  Build - 60', 'Quarterly numbers - 25', '✓ Words - 45', '  Hero by g', '  Prices', '  Footer'));
  // The left edge, a subline, a line above, and the whole of it indented: all of it stays inside, in its order.
  await change(g, id, (t) => L('  ✓ Words - 45', '    //> a subline', ...t.split('\n').slice(1).map((x) => `  ${x}`), 'Left edge', '  its own', '')); await settle(...all);
  assert.equal(under1({ docs: { p: { text: a.docs.p.text.replace('  //> a subline\n', '') } } }), L('✓ Words - 45', '  Hero by g', '  Prices', '  Footer', '  Left edge', '    its own'));
  assert.equal(tidy(g.docs[id].text), L('✓ Words - 45', '  //> a subline', '  Hero by g', '  Prices', '  Footer', '  Left edge', '    its own')); assert.match(a.docs.p.text, /^Sam’s.*\nLaunch\n {2}Build - 60\nQuarterly numbers - 25\n✓ Words/);
  // Everything deleted by the other person: the line stays. What they write next takes its place.
  await change(g, id, () => ''); await settle(...all); assert.equal(a.docs.p.text, L('Sam’s surprise party', 'Launch', '  Build - 60', 'Quarterly numbers - 25', '✓ Words - 45')); assert.equal(g.docs[id].text, '');
  await change(g, id, () => 'Fresh start'); await settle(...all); assert.equal(a.docs.p.text.split('\n').at(-1), 'Fresh start'); assert.equal(g.docs[id].text, 'Fresh start');
  if (b) assert.equal(b.docs.p.text, a.docs.p.text);
});
test('a line edited together, renamed by both at once: both names stay, inside it, the same on every side', async () => {
  const { a, b, g, id } = await together('both-rename');
  a.docs.p.text = a.docs.p.text.replace('Copy - 30', 'Words - 30'); a.sync.follow(); g.docs[id].text = g.docs[id].text.replace('Copy - 30', 'Texts - 30'); await settle(a, g, b);
  const t = g.docs[id].text; assert.match(t, /Words/); assert.match(t, /Texts/); assert.equal(t.split('\n').filter((x) => !/^ /.test(x)).length, 1); assert.equal(b.docs.p.text, a.docs.p.text);
  for (const w of ['Hero', 'Pricing', 'Words', 'Texts']) { assert.equal(t.split(w).length, 2, w); assert.equal(a.docs.p.text.split(w).length, 2, w); } assert.ok(!/party|Build|Quarterly/.test(t));
});
for (const account of [true, false]) test(`a line edited together, deleted ${account ? 'in an account' : 'without one'}: an undo brings it back with what was written meanwhile, and after a minute the link ends`, async () => {
  const { a, b, g, id } = await together(`both-gone-${account}`, account), all = [a, b, g].filter(Boolean), whole = a.docs.p.text, without = whole.split('\n').filter((_, i) => i < 2 || i > 4).join('\n');
  await change(a, 'p', () => without); await settle(...all); assert.match(g.docs[id].text, /Hero/);
  await change(g, id, (t) => `${t}\n  meanwhile`); await settle(...all); assert.equal(a.docs.p.text, without);
  await change(a, 'p', () => whole); await settle(...all); assert.equal(a.docs.p.text, whole.replace('    Pricing', '    Pricing\n    meanwhile')); assert.ok(a.sync.lineOf('p', 2));
  // On another page it isn't this line any more.
  a.docs.q = page('Elsewhere', 'Q'); await change(a, 'p', () => without); ahead += 61e3; await settle(...all);
  assert.deepEqual(a.notes, ['The line you shared is gone, so its live link has ended.']); assert.equal(g.sync.linked(id), null); assert.match(g.docs[id].text, /meanwhile/); assert.equal(a.docs.p.text, without); if (b) { assert.equal(b.docs.p.text, without); assert.deepEqual(b.sync.together('p'), []); }
});
test('a line edited together, with dates: they go both ways, join with a new size, and the page’s own stay home', async () => {
  const { a, b, g, id } = await together('both-dates');
  a.docs.p.kind = 'project'; a.docs.p.meta = ['due: 2027-09-09'];
  await change(a, 'p', (t) => t.replace('Copy - 30', 'Copy - 30 !by 2027-02-01').replace('Quarterly numbers - 25', 'Quarterly numbers - 25 !2027-08-08')); await settle(b, g);
  assert.match(g.docs[id].text, /^Copy - 30 !by 2027-02-01$/m);
  // Each changes a part of the same lines before hearing of the other's.
  a.docs.p.text = a.docs.p.text.replace('Hero', 'Hero - 15').replace('Copy - 30', 'Copy - 45'); g.docs[id].text = g.docs[id].text.replace('Hero', 'Hero !every fri').replace('02-01', '02-03'); a.sync.follow(); g.sync.follow();
  await settle(a, g, b); const want = L('Copy - 45 !by 2027-02-03', '  Hero - 15 !every fri', '  Pricing');
  assert.equal(under1(a), want); assert.equal(under1(b), want); assert.equal(tidy(g.docs[id].text), want);
  assert.match(b.docs.p.text, /^Quarterly numbers - 25 !2027-08-08$/m); assert.deepEqual(a.docs.p.meta, ['due: 2027-09-09']);
  assert.ok(!/2027-0[89]|Quarterly/.test(JSON.stringify(g.docs) + g.saved), 'nothing else of the page reached them');
});
test('a line edited together, ended from either of your devices: everyone keeps what they have, and it stays ended', async () => {
  const { a, b, g, id, url } = await together('both-end'); const view = await a.sync.shareView('p', 2); await settle(a, b);
  await change(g, id, (t) => `${t}\n  from g`); await settle(a, b, g);
  const was = a.docs.p.text; assert.match(was, /from g/); assert.match((await see(view)).text, /from g/, 'who only looks sees it too');
  await b.sync.stopLine(b.sync.lineOf('p', 2)); await settle(a, b, g); assert.equal(g.sync.linked(id), null); assert.ok(await see(view), 'the view-only link goes on');
  g.docs[id].text += '\n  after'; await settle(g, a, b); for (const d of [a, b]) { assert.equal(d.docs.p.text, was); assert.deepEqual(d.sync.together('p'), []); } await assert.rejects(device().sync.join(codeOf(url)), (e) => e.status === 404);
  const again = await a.sync.shareLine('p', 2); await a.sync.stopView(a.sync.viewOf('p', 2)); await ended(view); assert.ok(await device().sync.join(codeOf(again)), 'and the other way round');
});
test('a line inside a line, both edited together: each person has only theirs', async () => {
  const { a, b, g, id } = await together('both-nested'); const outer = await a.sync.shareLine('p', 1); await settle(a, b); const h = device(), all = [a, b, g, h], big = await h.sync.join(codeOf(outer));
  g.docs[id].text += '\n  from g'; h.docs[big].text = h.docs[big].text.replace('    Hero', '    Hero by h').replace('  Build - 60', '  Build - 90'); await settle(...all);
  assert.equal(g.docs[id].text, L('Copy - 30', '  Hero by h', '  Pricing', '  from g')); assert.equal(h.docs[big].text, L('Launch', '  Copy - 30', '    Hero by h', '    Pricing', '    from g', '  Build - 90'));
  assert.equal(a.docs.p.text, L('Sam’s surprise party', h.docs[big].text, 'Quarterly numbers - 25')); assert.equal(b.docs.p.text, a.docs.p.text);
  await change(h, big, (t) => t.replace('  Build - 90\n', '').replace('Launch', 'Launch\n  Build - 90')); await settle(...all); assert.match(g.docs[id].text, /^Copy/); assert.ok(!/Build/.test(g.docs[id].text));
});
test('a line edited together, then its page shared too, then not: one device keeps it, then the account again', async () => {
  const { a, b, g, id } = await together('both-page'), by = (d) => Object.values(JSON.parse(d.saved).lines)[0].by, h = device();
  const pid = await h.sync.join(codeOf(await a.sync.share('p'))); await settle(a, b, g, h); assert.ok(by(a)); assert.equal(by(b), by(a));
  await change(g, id, (t) => `${t}\n  from g`); await change(h, pid, (t) => `${t}\nfrom h`); await change(b, 'p', (t) => t.replace('Hero', 'Hero by b')); await settle(a, b, g, h);
  const want = L('Sam’s surprise party', 'Launch', '  Copy - 30', '    Hero by b', '    Pricing', '    from g', '  Build - 60', 'Quarterly numbers - 25', 'from h'); for (const t of [a.docs.p.text, b.docs.p.text, h.docs[pid].text]) assert.equal(t, want); assert.equal(g.docs[id].text, L('Copy - 30', '  Hero by b', '  Pricing', '  from g'));
  await a.sync.stop('p'); await settle(a, b, g); assert.equal(by(a), undefined); assert.equal(by(b), undefined);
  a.net = false; await change(g, id, (t) => `${t}\n  once more`); await settle(b, g); assert.match(b.docs.p.text, /from g\n {4}once more\n {2}Build/, 'so any device carries it'); a.net = true; await settle(a, b); assert.equal(a.docs.p.text, b.docs.p.text);
});
test('a line edited together before signing in, and after signing out', async () => {
  const { a, g, id } = await together('both-join', false); g.docs[id].text += '\n  before'; await g.sync.sync(); await signIn(a); const b = device(); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await settle(a, b, g);
  assert.match(b.docs.p.text, /before/); assert.equal(b.sync.together('p').length, 1); await a.sync.signOut(); assert.equal(a.sync.together('p').length, 0);
  a.docs.p.text += '\nsigned out'; await change(g, id, (t) => `${t}\n  after`); await settle(b, g, a); assert.match(b.docs.p.text, /before\n {4}after/); assert.ok(!/after/.test(a.docs.p.text));
  await signIn(a); await settle(a, b, g); assert.equal(a.docs.p.text, b.docs.p.text); assert.match(a.docs.p.text, /before\n {4}after[^]*signed out/); assert.equal(a.sync.together('p').length, 1);
});
test('what’s in a shared line goes by indentation: a code block left open takes nothing in', async () => {
  const text = L('Plan', '  ```', '  a = 1', 'Secret', '  ```', '  b = 2', '  ```'); next('both-code'); const a = device({ p: page(text) }), g = device(), id = await g.sync.join(codeOf(await a.sync.shareLine('p', 0)));
  assert.equal(g.docs[id].text, L('Plan', '  ```', '  a = 1')); await change(g, id, (t) => `${t}\n  \`\`\`\n  \`\`\``); await settle(a, g); assert.ok(!/Secret|b = 2/.test(JSON.stringify(g.docs) + g.saved)); assert.equal(a.docs.p.text, L('Plan', '  ```', '  a = 1', '  ```', '  ```', 'Secret', '  ```', '  b = 2', '  ```'));
});
test('someone pressing Enter at the end of a shared line keeps their new line', async () => {
  const { a, b, g, id } = await together('both-blank'); await change(g, id, (t) => `${t}\n  `); await change(a, 'p', (t) => t.replace('Hero', 'Hero 2')); await settle(a, b, g);
  assert.equal(g.docs[id].text, L('Copy - 30', '  Hero 2', '  Pricing', '  ')); assert.match(a.docs.p.text, /Pricing\n {2}Build/);
});
test('with nothing new, a line edited together costs one look', async () => {
  const { a, b, g } = await together('both-cost'); await settle(a, b, g); const real = globalThis.fetch, asked = []; globalThis.fetch = (u, o) => { if (String(u).startsWith(`${base}/api/`)) asked.push(`${o?.method} ${new URL(u).pathname.split('/')[2]}`); return real(u, o); };
  try { await a.sync.sync(); } finally { globalThis.fetch = real; } assert.deepEqual(asked.sort(), ['GET rooms', 'GET vault']);
});
test('closed just as the account’s words reach the page: they aren’t taken for its own, and don’t double', async () => {
  const { a, b, g, id } = await together('both-closed'); b.docs.p.text = b.docs.p.text.replace('    Pricing', '    Pricing\n    from b'); b.sync.follow();
  await change(g, id, (t) => `${t}\n  from g`); await settle(a, g);
  b.applied = () => { b.applied = null; queueMicrotask(() => b.sync.reload()); }; await b.sync.sync(); assert.equal(b.applied, null); assert.match(b.docs.p.text, /from g/);
  await change(g, id, () => L('Copy - 30', 'Left edge', '  Hero', '  Pricing', '  from g')); await settle(a, b, g);
  for (const t of [a.docs.p.text, b.docs.p.text, g.docs[id].text]) for (const w of ['from g', 'from b', 'Hero', 'Pricing']) assert.equal(t.split(w).length, 2, `${w}: ${t}`);
});
// ─── An app that doesn't know where the line ends ───
const inRoom = async (url) => { const l = C.readLink(codeOf(url)); return JSON.stringify(await C.open(l.k, (await (await send('GET', `/api/rooms/${l.r}?v=0`)).json()).data)); };
const resume = (d, n) => d.sync.resumeLine(d.sync.lineOf('p', n));
for (const v of OLD.filter((x) => x !== 'v2.16')) test(`an older app (${v}) on the account writes in the page: paused both ways until the owner has looked`, async (t) => {
  if (!(await oldClient(v))) return t.skip('no such tag here');
  const { a, b, g, id, url } = await together(`pause-${v}`), o = device({}, await oldClient(v)); await signIn(o); await o.sync.enterKey(a.sync.recoveryKey()); await settle(a, b, o, g);
  // Its timer, its settings and its other pages are no reason to.
  o.run = { docId: 'p', phase: 'work' }; o.sync.touchedRun(); o.docs.z = page('Other', 'Z'); await settle(o, a, b); assert.ok(a.docs.z); assert.equal(a.sync.pausedLine('p', 2), null);
  o.docs.p.text = o.docs.p.text.replace('    Pricing', '    Pricing\n    private'); await settle(o, a, b);
  for (const d of [a, b]) { assert.deepEqual(d.sync.pausedLine('p', 2), { why: 'old', here: true }); assert.equal(d.notes.filter((x) => /“Copy” together is paused/.test(x)).length, 1, 'said once'); }
  await change(a, 'p', (x) => x.replace('Hero', 'Hero by a')); await change(g, id, (x) => `${x}\n  from g`); await settle(a, b, o, g);
  assert.doesNotMatch(await inRoom(url), /private|by a/); assert.doesNotMatch(a.docs.p.text, /from g/); assert.match(b.docs.p.text, /Hero by a/, 'your own devices go on');
  await change(b, 'p', (x) => x.replace('    private\n', '')); await resume(b, 2); await settle(b, a, o, g);
  assert.equal(g.docs[id].text, L('Copy - 30', '  Hero by a', '  Pricing', '  from g')); assert.equal(under1(a), g.docs[id].text); assert.equal(a.sync.pausedLine('p', 2), null);
  o.docs.p.text += '\nonce more'; await settle(o, a); assert.equal(a.sync.pausedLine('p', 2).why, 'old', 'and again the next time');
});
test('resuming is for what the owner saw: if the page changes first, it stays paused', async (t) => {
  if (!(await oldClient('v2.10'))) return t.skip('no such tag here');
  const { a, b, g, url } = await together('pause-race'), o = device({}, await oldClient('v2.10')); await signIn(o); await o.sync.enterKey(a.sync.recoveryKey()); await settle(a, b, o, g);
  o.docs.p.text += '\nold'; await settle(o, a, b); o.docs.p.text = o.docs.p.text.replace('    Hero', '    Hero\n    private'); await o.sync.sync();
  await assert.rejects(resume(a, 2)); assert.ok(a.sync.pausedLine('p', 2)); assert.doesNotMatch(await inRoom(url), /private/);
  a.net = false; await assert.rejects(resume(a, 2)); a.net = true; assert.ok(a.sync.pausedLine('p', 2));
});
test('a page shared whole: someone there editing elsewhere pauses nothing, and in the line it does', async () => {
  const { a, b, g, id, url } = await together('pause-page'), h = device(), pid = await h.sync.join(codeOf(await a.sync.share('p'))), all = [a, b, h, g]; await settle(...all);
  await change(h, pid, (t) => `${t}\nfrom h`); await change(b, 'p', (t) => t.replace('Hero', 'Hero by b')); await settle(...all);
  assert.equal(a.sync.pausedLine('p', 2), null); assert.match(g.docs[id].text, /Hero by b/);
  await change(h, pid, (t) => t.replace('    Pricing', '    Pricing\n    h in it')); await settle(...all);
  assert.deepEqual(a.sync.pausedLine('p', 2), { why: 'page', here: true }); assert.deepEqual(b.sync.pausedLine('p', 2), { why: 'page', here: false }); assert.doesNotMatch(await inRoom(url), /h in it/);
  await assert.rejects(resume(b, 2)); await resume(a, 2); await settle(...all); assert.match(g.docs[id].text, /h in it/); assert.equal(b.sync.pausedLine('p', 2), null);
});
test('a line taken into or out of the shared one on one device, and changed or moved on another, is there once', () => {
  const b = L('Top', 'Bullet', '  one', '  two', 'Out', 'End'), at = (t) => t.split('\n').indexOf('Bullet');
  const go = (m, t) => { const o = C.mergeAround(b, m, t, [{ b: at(b), m: at(m), t: at(t) }]), l = o.text.split('\n'); assert.equal(l[o.at[0]], 'Bullet'); return [o.text, l.slice(o.at[0], endOf(l, o.at[0]) + 1).join('\n')]; };
  const into = L('Top', 'Bullet', '  one', '  two', '  Out', 'End'), out = L('Top', 'Bullet', '  two', 'Out', 'one', 'End');
  for (const swap of [false, true]) {
    const both = (m, t) => (swap ? go(t, m) : go(m, t));
    assert.equal(both(into, b.replace('Out', '✓ Out'))[1], L('Bullet', '  one', '  two', '  ✓ Out'));
    assert.equal(both(into, into.replace('Out', '✓ Out'))[1], L('Bullet', '  one', '  two', '  ✓ Out'), 'put back on both, and ticked on one');
    assert.equal(both(out, b.replace('one', '✓ one'))[0], L('Top', 'Bullet', '  two', 'Out', '✓ one', 'End'));
    assert.equal(both(into, L('Top', 'Bullet', '  Out', '  one', '  two', 'End'))[0].split('Out').length, 2, 'to two places in it');
  }
});
test('lines crossing the edge of a shared one on both sides: each there once, and only one the owner put there is in it (random)', () => {
  let seed = 41; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 20000; round++) {
    const names = ['apricot', 'bicycle', 'cupboard', 'dolphin', 'envelope', 'fjord', 'guitar', 'hazelnut'].slice(0, 4 + rnd(5)), start = names.map((n) => ({ n, in: !rnd(2), tick: false }));
    const text = (v) => L('Top', ...v.out1.map((x) => (x.tick ? '✓ ' : '') + x.n), 'Bullet', ...v.in.map((x) => `  ${x.tick ? '✓ ' : ''}${x.n}`), 'Mid', ...v.out2.map((x) => (x.tick ? '✓ ' : '') + x.n), 'End');
    const first = { out1: start.filter((x, i) => !x.in && i % 2), in: start.filter((x) => x.in), out2: start.filter((x, i) => !x.in && !(i % 2)) };
    const edit = () => { const v = structuredClone(first); for (let k = rnd(4); k >= 0; k--) { const all = Object.values(v).filter((p) => p.length), p = all[rnd(all.length)], i = rnd(p.length); if (rnd(2)) p[i].tick = true; else { const [x] = p.splice(i, 1), to = Object.values(v)[rnd(3)]; to.splice(rnd(to.length + 1), 0, x); } } return v; };
    const x = edit(), y = edit(), [b, m, t] = [first, x, y].map(text), at = (s) => s.split('\n').indexOf('Bullet'), o = C.mergeAround(b, m, t, [{ b: at(b), m: at(m), t: at(t) }]), l = o.text.split('\n'), block = l.slice(o.at[0], endOf(l, o.at[0]) + 1).join('\n'), say = JSON.stringify({ round, b, m, t, out: o.text });
    for (const n of names) {
      assert.equal(o.text.split(n).length, 2, `${n}: ${say}`); const was = (v) => v.in.some((q) => q.n === n);
      if (!was(x) && !was(y)) assert.ok(!block.includes(n), `${n} is shared: ${say}`); if (was(x) && was(y)) assert.ok(block.includes(n), `${n} left: ${say}`);
      if ([x, y].some((v) => Object.values(v).flat().find((q) => q.n === n).tick)) assert.ok(o.text.includes(`✓ ${n}`), `${n} lost its tick: ${say}`);
    }
  }
});
test('the shared line moved while another device writes in that spot: what it wrote stays outside', () => {
  const b = L('Home', '  paint', 'Launch', '  Copy', '    Hero', 'Last'), moved = L('Home', '  paint', 'Copy', '  Hero', 'Launch', 'Last'), wrote = L('Home', '  paint', '  private', 'Launch', '  Copy', '    Hero', 'Last');
  for (const [m, t, at] of [[moved, wrote, { b: 3, m: 2, t: 4 }], [wrote, moved, { b: 3, m: 4, t: 2 }]]) {
    const out = C.mergeAround(b, m, t, [at]), l = out.text.split('\n'); assert.equal(l[out.at[0]], 'Copy');
    assert.equal(l.slice(out.at[0], endOf(l, out.at[0]) + 1).join('\n'), L('Copy', '  Hero')); assert.equal(out.text.split('private').length, 2, out.text);
  }
});
for (const account of [true, false]) test(`a line edited together that grows too long ${account ? 'in an account' : 'without one'}: it says so, and goes on once it’s shorter`, async () => {
  const { a, b, g, id } = await together(`line-long-${account}`, account), all = [a, b, g].filter(Boolean), was = a.docs.p.text;
  const long = Array.from({ length: 1500 }, () => `    ${randomBytes(300).toString('base64')}`).join('\n');
  await change(a, 'p', (t) => t.replace('    Pricing', `    Pricing\n${long}`)); await a.sync.sync(); assert.match(a.sync.status().error, /too (long|big) to sync/); assert.equal(g.docs[id].text, L('Copy - 30', '  Hero', '  Pricing'));
  await change(a, 'p', () => was.replace('Hero', 'Hero 2')); await settle(...all); assert.equal(a.sync.status().error, '');
  await change(g, id, (t) => `${t}\n  from g`); await settle(...all);
  assert.equal(g.docs[id].text, L('Copy - 30', '  Hero 2', '  Pricing', '  from g')); assert.equal(under1(a), g.docs[id].text); if (b) assert.equal(b.docs.p.text, a.docs.p.text);
});
test('an account too big to open again is never sent, and says why', async () => {
  next('too-big'); const line = 'the same few words, over and over, which pack down to nearly nothing\n', a = device({ p: page('small') }); await signIn(a); await a.sync.sync();
  const b = device(); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await b.sync.sync(); assert.equal(b.docs.p.text, 'small');
  a.docs.big = page(line.repeat(130000), 'Big'); await a.sync.sync(); assert.match(a.sync.status().error, /too big to sync/);
  b.docs.p.text = 'still going'; await b.sync.sync(); assert.equal(b.sync.status().error, '', 'the others carry on'); assert.equal(b.docs.p.text, 'still going');
  delete a.docs.big; await a.sync.sync(); assert.equal(a.sync.status().error, ''); assert.equal(a.docs.p.text, 'still going');
});
test('a shared page that grows too long says so, and goes on once it’s shorter', async () => {
  next('too-long'); const words = Array.from({ length: 1500 }, () => randomBytes(300).toString('base64')).join('\n'), a = device({ p: page('one') }); await a.sync.share('p'); await a.sync.sync();
  a.docs.p.text = words; await a.sync.sync(); assert.match(a.sync.status().error, /too long to sync/);
  a.docs.p.text = 'two'; await a.sync.sync(); assert.equal(a.sync.status().error, '');
});
test('ver with data merges with unsent words, skips GET, and ignores out-of-order versions', async () => {
  next('ver-push');
  const a = device({ p: page(L('alpha - 10', 'beta - 10')) });
  const link = await a.sync.share('p'); await a.sync.sync();
  const b = device(); const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  // Device A writes v2 and v3
  a.docs.p.text = L('alpha - 10', 'beta - 20'); await a.sync.sync();
  const v2 = await (await fetch(`${base}/api/rooms/${info.r}?v=0`)).json();
  a.docs.p.text = L('alpha - 10', 'beta - 20', 'gamma - 5'); await a.sync.sync();
  const v3 = await (await fetch(`${base}/api/rooms/${info.r}?v=0`)).json();
  // Device B has unsent words on line 1, and receives v3 then stale v2 out of order
  b.docs[bid].text = L('alpha - 15', 'beta - 10');
  b.sync.pushRoom(info.r, v3.version, v3.data);
  b.sync.pushRoom(info.r, v2.version, v2.data); // older: must be ignored
  // Intercept GET /api/rooms to prove v3 used pushRoom and skipped GET
  let roomGets = 0;
  b.hang = (u, o) => { if (o?.method === 'GET' && u.includes('/api/rooms/')) roomGets++; return false; };
  // Device B syncs: should merge alpha - 15 with beta - 20 & gamma - 5 without overwriting B's unsent words
  await b.sync.sync();
  assert.equal(b.docs[bid].text, L('alpha - 15', 'beta - 20', 'gamma - 5'));
  await a.sync.sync();
  assert.equal(a.docs.p.text, L('alpha - 15', 'beta - 20', 'gamma - 5'));
  assert.equal(roomGets, 0);
});
test('people roster: two people adding names at the same moment both stay, and a word write never drops a name', async () => {
  next('people-concurrent');
  const a = device({ p: page('one - 10') }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);

  // Both set names at the exact same moment, and B also edits words
  a.settings.displayName = 'Sam';
  b.settings.displayName = 'Alex';
  b.docs[bid].text = L('one - 10', 'two - 5');
  await Promise.all([a.sync.sync(), b.sync.sync()]);
  await a.sync.sync(); await b.sync.sync();

  const aNames = Object.values(a.sync.people('p')).map((x) => x.name).sort();
  const bNames = Object.values(b.sync.people(bid)).map((x) => x.name).sort();
  assert.deepEqual(aNames, ['Alex', 'Sam']);
  assert.deepEqual(bNames, ['Alex', 'Sam']);
  assert.equal(a.docs.p.text, L('one - 10', 'two - 5'));
  assert.equal(b.docs[bid].text, L('one - 10', 'two - 5'));

  // A name added while someone else's words are on their way
  a.settings.displayName = 'Sammy';
  b.docs[bid].text = L('one - 10', 'two - 5', 'three - 5');
  await b.sync.sync(); // B's words land first
  await a.sync.sync(); // A's name merges on top without losing B's words
  await b.sync.sync();
  assert.deepEqual(Object.values(b.sync.people(bid)).map((x) => x.name).sort(), ['Alex', 'Sammy']);
  assert.equal(a.docs.p.text, L('one - 10', 'two - 5', 'three - 5'));

  // View-only payload omits `people`
  const vLink = await a.sync.shareView('p'); await a.sync.sync();
  const vInfo = C.readLink(vLink.split('#p=')[1], 'V');
  const vGot = await (await fetch(`${base}/api/views/${vInfo.r}?v=0`)).json();
  const vOpen = await C.open(vInfo.k, vGot.data);
  assert.equal('people' in vOpen, false);
  // Sanity: room payload does have `people`
  const rGot = await (await fetch(`${base}/api/rooms/${info.r}?v=0`)).json();
  const rOpen = await C.open(info.k, rGot.data);
  assert.equal(Object.keys(rOpen.people).length, 2);

  // Older app (2.18) writes without `people`: newer client puts its name back without losing words
  const oldPayload = await C.seal(info.k, { kind: 'plan', name: 'Today', text: L('one - 10', 'two - 5', 'three - 5', 'from old') });
  const oldPut = await fetch(`${base}/api/rooms/${info.r}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: oldPayload, version: rGot.version }) });
  assert.equal(oldPut.status, 200);
  await a.sync.sync();
  assert.equal(a.docs.p.text, L('one - 10', 'two - 5', 'three - 5', 'from old'));
  assert.ok(Object.values(a.sync.people('p')).some((x) => x.name === 'Sammy'));
});
test('people roster: signed-in user syncs displayName and personId across devices, and tombstones prune after 30 days', async () => {
  next('people-account');
  const a = device({ p: page('one') }); await signIn(a);
  a.settings.displayName = 'Priya';
  const link = await a.sync.share('p'); await a.sync.sync();
  const b = device(); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await b.sync.sync();
  assert.equal(b.settings.displayName, 'Priya');
  assert.equal(b.sync.personId('p'), a.sync.personId('p'));

  // Tombstone pruning in mergePeople
  const now = 1_800_000_000_000;
  const pruned = M.mergePeople(
    { old1: { removed: true, updatedAt: now - 31 * 864e5 }, fresh: { removed: true, updatedAt: now - 1000 } },
    { keep: { name: 'Jo', updatedAt: now - 5000 } },
    now,
  );
  assert.deepEqual(Object.keys(pruned).sort(), ['fresh', 'keep']);
});
test('step1-review-2: syncRoom never gives up with unsent words when direct is false and stale pushed version is present', async () => {
  next('rev-2');
  const a = device({ p: page(L('one - 10', 'two - 10')) }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  // Simulate room with no base yet (version 0, direct is false) + stale push v0 while B has unsent words
  const st = JSON.parse(b.saved);
  st.rooms[bid].base = null;
  st.rooms[bid].version = 0;
  b.saved = JSON.stringify(st);
  b.sync.reload();
  b.docs[bid].text = L('one - 15', 'two - 10');
  b.sync.pushRoom(info.r, 0, 'stale-v0-data');
  await b.sync.sync();
  await a.sync.sync();
  assert.ok(a.docs.p.text.includes('one - 15'), `unsent words lost: ${a.docs.p.text}`);
  assert.equal(a.docs.p.text, b.docs[bid].text);
});
test('step1-review-3: pushed words that do not open are dropped and fall back to GET', async () => {
  next('rev-3');
  const a = device({ p: page('hello - 10') }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  a.docs.p.text = 'hello - 25'; await a.sync.sync();
  // Push corrupt data for v2 into B
  b.sync.pushRoom(info.r, 2, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  await b.sync.sync();
  assert.equal(b.sync.status().error, '');
  assert.equal(b.docs[bid].text, 'hello - 25');
});
test('step1-review-4: ending a link or signing out forgets pushed room data', async () => {
  next('rev-4');
  const a = device({ p: page('start - 10') }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  // Queue a bogus future v99 push on B, then stop/leave and rejoin
  b.sync.pushRoom(info.r, 99, 'BBBBBBBBBBBBBBBBBBBBBBBBBBBB');
  await b.sync.stop(bid);
  const bid2 = await b.sync.join(link.split('#p=')[1]);
  // If pushed[r] was forgotten on leave, syncing does NOT try to open v99
  a.docs.p.text = 'start - 20'; await a.sync.sync();
  let gets = 0;
  b.hang = (u, o) => { if (o?.method === 'GET' && u.includes(`/api/rooms/${info.r}`)) gets++; return false; };
  await b.sync.sync();
  assert.equal(b.docs[bid2].text, 'start - 20');
  assert.ok(gets >= 1);
});
test('step1-review-5: random concurrent edits with out-of-order, skipped, and echo pushes lose or double nothing', async () => {
  next('rev-5');
  let seed = 1337;
  const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  const a = device({ p: page(L('seed 0', 'seed 1', 'seed 2')) }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  const history = []; // { version, data }
  const added = [];
  // Deliver own echo between a successful PUT and its response reaching client.js
  const wrapEcho = (dev) => {
    const origUse = dev.use;
    const host = {
      pages: () => structuredClone(dev.docs), order: () => Object.keys(dev.docs),
      extras: () => structuredClone({ settings: dev.settings, wins: { day: '', n: 0 }, pomoStreak: 0, run: dev.run }),
      apply: (v) => { dev.docs = Object.fromEntries(v.order.map((id) => [id, structuredClone(v.pages[id])])); dev.settings = { ...v.settings }; dev.run = structuredClone(v.run.v); },
      page: (id) => (dev.docs[id] ? { ...dev.docs[id] } : null),
      applyPage: (id, p) => { Object.assign(dev.docs[id], p); },
      addPage: (p) => { const id = `got${dev.n++}${Math.random()}`; dev.docs[id] = { ...p }; return id; },
      branch: (id, line) => cutOut(dev.docs[id], line), title: (kind, line) => cutOut({ kind, text: line }, 0)?.name ?? '', untouched: (id) => dev.samples.has(id), busy: () => false, backup: () => {}, changed: () => {}, note: (t) => dev.notes.push(t),
    };
    dev.sync = C.createSync({
      host, server: base, storage: { get: () => dev.saved, set: (s) => { dev.saved = s; } },
      fetch: async (u, o) => {
        const res = await fetch(u, o);
        if (o?.method === 'PUT' && String(u).includes(`/api/rooms/${info.r}`) && res.ok) {
          const body = JSON.parse(o.body);
          const cloned = res.clone();
          const ans = await cloned.json();
          // Echo arrives via WS before HTTP response is returned to syncRoom
          if (rnd(2)) dev.sync.pushRoom(info.r, ans.version, body.data);
        }
        return res;
      },
    });
    void origUse;
  };
  wrapEcho(a); wrapEcho(b);

  for (let step = 0; step < 30; step++) {
    const target = rnd(2) ? [a, 'p', 'A'] : [b, bid, 'B'];
    const [dev, docId, tag] = target;
    const line = `${tag}-item-${step}`;
    added.push(line);
    const lines = dev.docs[docId].text.split('\n');
    lines.splice(rnd(lines.length + 1), 0, line);
    dev.docs[docId].text = lines.join('\n');

    await dev.sync.sync();
    const cur = await (await fetch(`${base}/api/rooms/${info.r}?v=0`)).json();
    history.push(cur);

    // Randomly deliver latest, skipped, or out-of-order push to the other device
    const other = dev === a ? b : a;
    const mode = rnd(4);
    if (mode === 0) {
      other.sync.pushRoom(info.r, cur.version, cur.data);
    } else if (mode === 1 && history.length >= 2) {
      // Out-of-order: latest then older
      const older = history[rnd(history.length - 1)];
      other.sync.pushRoom(info.r, cur.version, cur.data);
      other.sync.pushRoom(info.r, older.version, older.data);
    } else if (mode === 2 && history.length >= 3) {
      // Older only, then later sync skips directly to newest
      const older = history[rnd(history.length - 1)];
      other.sync.pushRoom(info.r, older.version, older.data);
    }
    if (rnd(2)) await other.sync.sync();
  }
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(a.docs.p.text, b.docs[bid].text);
  const finalLines = a.docs.p.text.split('\n');
  for (const item of added) {
    assert.equal(finalLines.filter((x) => x === item).length, 1, `item ${item} count mismatch in:\n${a.docs.p.text}`);
  }
});
test('step23-review-1: own devices with distinct personIds settle on smaller id in both orders, 3 devices, and offline device', async () => {
  for (const order of ['larger-first', 'smaller-first']) {
    next(`rev23-1-${order}`);
    // Simulate all 3 upgrading from 2.18 (room has no people yet, vault has no person.<r> yet)
    const a = device({ p: page('one - 10') }); await signIn(a);
    const link = await a.sync.share('p'); await a.sync.sync();
    const info = C.readLink(link.split('#p=')[1]);
    const b = device(); await signIn(b); await b.sync.enterKey(a.sync.recoveryKey()); await b.sync.sync();
    const c = device(); await signIn(c); await c.sync.enterKey(a.sync.recoveryKey()); await c.sync.sync();

    const clearVaultPerson = async () => {
      const vg = await (await fetch(`${base}/api/vault?v=0`, { headers: { authorization: `Bearer ${a.sync.account().token}` } })).json();
      const vo = await C.open(a.sync.account().key, vg.data);
      delete vo.settings[`person.${info.r}`];
      const sealed = await C.seal(a.sync.account().key, vo);
      const put = await fetch(`${base}/api/vault`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.sync.account().token}` }, body: JSON.stringify({ data: sealed, version: vg.version }) });
      assert.equal(put.status, 200);
    };
    await clearVaultPerson();
    const ids = order === 'larger-first'
      ? ['pid_zzzz_first', 'pid_mmmm_second', 'pid_aaaa_offline']
      : ['pid_aaaa_first', 'pid_mmmm_second', 'pid_zzzz_offline'];
    const vg = await (await fetch(`${base}/api/vault?v=0`, { headers: { authorization: `Bearer ${a.sync.account().token}` } })).json();
    const vo = await C.open(a.sync.account().key, vg.data);
    [a, b, c].forEach((d, idx) => {
      d.settings.displayName = 'Sam';
      const s = JSON.parse(d.saved);
      s.version = vg.version;
      s.base = structuredClone(vo);
      s.person = { ...s.person, [info.r]: ids[idx] };
      d.saved = JSON.stringify(s); d.sync.reload();
    });

    // c stays offline while a and b sync (first writer is a: larger in 'larger-first', smaller in 'smaller-first')
    await a.sync.sync();
    await b.sync.sync();
    for (let i = 0; i < 4; i++) { await a.sync.sync(); await b.sync.sync(); }
    assert.equal(a.sync.personId('p'), b.sync.personId('p'));
    assert.deepEqual(Object.values(a.sync.people('p')).map((x) => x.name), ['Sam']);
    const snapAB = () => [a, b].map((d) => { const s = JSON.parse(d.saved); return [s.version, s.rooms.p?.version]; });
    const beforeAB = snapAB();
    for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); }
    assert.deepEqual(snapAB(), beforeAB, `looped in ${order} before c came back`);

    // Now offline device c comes back online and syncs
    for (let i = 0; i < 5; i++) { await c.sync.sync(); await a.sync.sync(); await b.sync.sync(); }
    const wantId = [...ids].sort()[0];
    assert.equal(a.sync.personId('p'), wantId);
    assert.equal(b.sync.personId('p'), wantId);
    assert.equal(c.sync.personId('p'), wantId);
    for (const d of [a, b, c]) assert.deepEqual(Object.values(d.sync.people('p')).map((x) => x.name), ['Sam']);
    const snapAll = () => [a, b, c].map((d) => { const s = JSON.parse(d.saved); return [s.version, s.rooms.p?.version]; });
    const beforeAll = snapAll();
    for (let i = 0; i < 3; i++) { await a.sync.sync(); await b.sync.sync(); await c.sync.sync(); }
    assert.deepEqual(snapAll(), beforeAll, `looped in ${order} after c came back`);
  }
});
test('step23-review-4: shared-line writes from owner carry existing people without dropping them', async () => {
  next('rev23-4');
  const { a, g, id } = await together('rev23-line-people', true);
  g.settings.displayName = 'Alex';
  await g.sync.sync();
  const rLink = g.sync.linked(id);
  const before = await C.open(rLink.k, (await (await fetch(`${base}/api/rooms/${rLink.r}?v=0`)).json()).data);
  assert.ok(Object.values(before.people || {}).some((x) => x.name === 'Alex'));
  // Owner edits inside the shared line and syncs
  await change(a, 'p', (t) => t.replace('Hero', 'Hero edited'));
  await a.sync.sync(); await a.sync.sync();
  const after = await C.open(rLink.k, (await (await fetch(`${base}/api/rooms/${rLink.r}?v=0`)).json()).data);
  assert.ok(Object.values(after.people || {}).some((x) => x.name === 'Alex'), `owner dropped people: ${JSON.stringify(after)}`);
});
test('step23-review-5: ending a link sets person.<room> to 0 in the account', async () => {
  next('rev23-5');
  const a = device({ p: page('one - 10') }); await signIn(a);
  a.settings.displayName = 'Sam';
  const link = await a.sync.share('p'); await a.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  await a.sync.stop('p'); await a.sync.sync();
  const vaultGot = await (await fetch(`${base}/api/vault?v=0`, { headers: { authorization: `Bearer ${a.sync.account().token}` } })).json();
  const vaultOpen = await C.open(a.sync.account().key, vaultGot.data);
  assert.equal(vaultOpen.settings[`person.${info.r}`], 0);
});
test('step23-review-6: future updatedAt over a day ahead is clamped to now so legitimate edits win', () => {
  const now = 1_800_000_000_000;
  const farFuture = now + 365 * 864e5;
  const merged = M.mergePeople(
    { person_1: { name: 'Real', updatedAt: now + 5000 } },
    { person_1: { name: 'Pinned', updatedAt: farFuture } },
    now,
  );
  assert.equal(merged.person_1.name, 'Real');
  assert.ok(merged.person_1.updatedAt <= now + 864e5);
});
test('step23-review-7: deleting a shared page mid-sync between tries does not crash', async () => {
  next('rev23-7');
  const a = device({ p: page('one - 10') }), b = device();
  const link = await a.sync.share('p'); await a.sync.sync();
  const bid = await b.sync.join(link.split('#p=')[1]); await b.sync.sync();
  const info = C.readLink(link.split('#p=')[1]);
  // A moves room to v2 so B's direct PUT gets 409; during that PUT, B deletes its local page!
  a.docs.p.text = 'one - 20'; await a.sync.sync();
  b.docs[bid].text = 'one - 15';
  b.hang = (u, o) => {
    if (o?.method === 'PUT' && u.includes(`/api/rooms/${info.r}`)) {
      delete b.docs[bid];
    }
    return false;
  };
  await b.sync.sync();
  assert.equal(b.sync.status().error, '');
  assert.equal(b.sync.linked(bid), null);
});
