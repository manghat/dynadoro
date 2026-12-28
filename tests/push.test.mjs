// Rings for a closed app: the times in, one encrypted push out at each. `node --test tests/push.test.mjs`
// Runs both ways it can be hosted: one process with files, and the Vercel functions on Redis with a pretend Queues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/server.mjs';
import { cleanSub, encrypt, newKey, signer, vercelQueue } from '../server/push.mjs';
import { redisStore } from '../server/redis.mjs';

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const x = await f(); if (x) return x; } throw new Error('never happened'); };
const id = () => randomBytes(24).toString('base64url');
const words = (s) => Buffer.from(`sealed words: ${s}`).toString('base64url');

/** A browser's side of a subscription. */
function browser(host = 'fcm.googleapis.com') {
  const e = createECDH('prime256v1'); e.generateKeys(); const auth = randomBytes(16), pub = e.getPublicKey();
  const hk = (salt, key, info, n) => Buffer.from(hkdfSync('sha256', key, salt, info, n));
  return {
    sub: { endpoint: `https://${host}/send/${id()}`, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } },
    read(b) {
      const salt = b.subarray(0, 16), theirs = b.subarray(21, 21 + b[20]), rest = b.subarray(21 + b[20]);
      const ikm = hk(auth, e.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]), 32);
      const d = createDecipheriv('aes-128-gcm', hk(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hk(salt, ikm, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(rest.subarray(-16));
      const out = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]); assert.equal(out.at(-1), 2); return JSON.parse(out.subarray(0, -1));
    },
  };
}

// ─── The world outside: push services, Vercel Queues, Upstash. Nothing leaves this machine. ───
const real = globalThis.fetch, out = { pushes: [], queue: [], redis: [], answer: () => 201, consumer: null, done: 0, failed: 0 };
const data = new Map();
const redis = {
  GET: (k) => { const x = data.get(k); if (x && x.until && Date.now() > x.until) data.delete(k); return data.get(k)?.v ?? null; },
  SET: (k, v, ...o) => { if (o.includes('NX') && redis.GET(k) !== null) return null; const px = o.indexOf('PX'); data.set(k, { v: String(v), until: px < 0 ? 0 : Date.now() + +o[px + 1] }); return 'OK'; },
  DEL: (k) => (data.delete(k) ? 1 : 0), INCR: (k) => { const n = +(redis.GET(k) ?? 0) + 1; data.set(k, { ...data.get(k), v: String(n) }); return n; },
  PEXPIRE: (k, ms) => { data.get(k).until = Date.now() + +ms; return 1; }, EVAL: (_s, _n, k, mine) => (redis.GET(k) === mine ? redis.DEL(k) : 0),
};
const pushHost = /^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com)$/;
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url);
  if (u.hostname === 'localhost') return real(url, o);
  if (u.hostname === 'redis.test') { const [name, ...args] = JSON.parse(o.body); out.redis.push(name); return Response.json({ result: redis[name](...args) }); }
  if (u.hostname === 'fra1.vercel-queue.com') {
    assert.equal(o.headers.authorization, 'Bearer identity'); assert.equal(o.headers['vqs-deployment-id'], 'dpl_1');
    if (o.method === 'DELETE') { assert.equal(u.pathname, '/api/v3/topic/dynadoro-rings/consumer/group/lease/a%2Fb'); out.done++; return new Response(null, { status: 204 }); }
    assert.equal(u.pathname, '/api/v3/topic/dynadoro-rings');
    const key = o.headers['vqs-idempotency-key'], delay = +o.headers['vqs-delay-seconds']; assert.ok(+o.headers['vqs-retention-seconds'] > delay);
    if (key && out.queue.some((m) => m.key === key)) return Response.json({ messageId: 'dup' }, { status: 201 });
    const m = { key, delay, body: o.body }; out.queue.push(m); setTimeout(() => bring(m), delay * 1000).unref();
    return Response.json({ messageId: key }, { status: 201 });
  }
  if (!pushHost.test(u.hostname)) throw new Error(`the server called ${url}`);
  out.pushes.push({ url: u.href, headers: o.headers, body: o.body, at: Date.now(), redirect: o.redirect });
  return new Response(null, { status: out.answer(u) });
};
/** As Queues does it: hand the message over, and again a little later if it isn't answered with 200. */
async function bring(m, n = 1) {
  if (!out.consumer) return;
  const code = await out.consumer(JSON.parse(m.body)); if (code === 200) return;
  out.failed++; if (n < 4) setTimeout(() => bring(m, n + 1), 300);
}
const call = (handler, req) => new Promise((ok) => { let code; handler(req, { writeHead(c) { code = c; }, end(b) { ok({ code, out: b ? JSON.parse(b) : null }); } }); });

const KEY = newKey(), VERCEL = { PUSH_KEY: KEY, VERCEL_REGION: 'fra1', VERCEL_DEPLOYMENT_ID: 'dpl_1', PUBLIC_URL: 'https://dyna.test' };
async function files(env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dyna-push-')); let app, http, base;
  const up = async () => { app = await createApp({ DATA_DIR: dir, PUBLIC_URL: 'https://dyna.test', PUSH_KEY: KEY, ...env }); http = createServer(app.handler); await new Promise((ok) => http.listen(0, ok)); base = `http://localhost:${http.address().port}`; };
  const down = async () => { app.push.close(); http.closeAllConnections(); await new Promise((ok) => http.close(ok)); };
  await up();
  return {
    dir, async restart(ms = 0) { await down(); await wait(ms); await up(); },
    async post(b) { const r = await real(`${base}/api/push`, { method: 'POST', body: JSON.stringify(b) }); return { code: r.status, out: await r.json() }; },
    async get(path) { return (await real(base + path)).json(); },
    async records() { const n = await readdir(join(dir, 'push')).catch(() => []); return Promise.all(n.filter((x) => x.endsWith('.json')).map((x) => readFile(join(dir, 'push', x), 'utf8'))); },
    async close() { await down(); await rm(dir, { recursive: true, force: true }); },
  };
}
async function vercel() {
  data.clear(); Object.assign(out, { queue: [], done: 0, failed: 0 });
  const app = await createApp({ ...VERCEL, TRUST_PROXY: '1', store: redisStore('https://redis.test', 't'), queue: vercelQueue({ ...VERCEL }) });
  const headers = { 'x-vercel-oidc-token': 'identity', 'x-forwarded-for': '1.2.3.4' }, socket = {};
  const ask = (method, url, body) => call(app.handler, { method, url, headers, socket, body });
  out.consumer = async (body) => (await call(app.push.fromQueue, { method: 'POST', headers: { ...headers, 'ce-type': 'com.vercel.queue.v2beta', 'ce-vqsregion': 'fra1', 'ce-vqsconsumergroup': 'group', 'ce-vqsreceipthandle': 'a/b' }, socket, body })).code;
  return {
    app, post: (b) => ask('POST', '/api/push', b), get: async (p) => (await ask('GET', p)).out,
    records: async () => [...data].filter(([k]) => k.startsWith('dyna:push:')).map(([, x]) => x.v), async close() { out.consumer = null; },
  };
}
test.beforeEach(() => { out.pushes = []; out.answer = () => 201; });

test('the example in RFC 8291 comes out byte for byte', () => {
  const b = (s) => Buffer.from(s, 'base64url');
  const sub = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  const got = encrypt(sub, 'When I grow up, I want to be a watermelon', { salt: b('DGv6ra1nlYgDCS1FRnbzlw'), key: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') });
  assert.equal(got.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('the signature is one a push service accepts', () => {
  const s = signer(KEY, 'https://dyna.test'), [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(s.header('https://web.push.apple.com')), [h, p, sig] = t.split('.'), pub = Buffer.from(k, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const c = JSON.parse(Buffer.from(p, 'base64url')); assert.equal(c.aud, 'https://web.push.apple.com'); assert.equal(c.sub, 'https://dyna.test'); assert.ok(c.exp - Date.now() / 1000 < 86400);
  for (let i = 0; i < 300; i++) assert.equal(Buffer.from(newKey(), 'base64url').length, 32);
  assert.throws(() => signer('short', 'x'), /PUSH_KEY/);
});
test('only real push services are ever called', () => {
  const { sub } = browser(), at = (endpoint) => () => cleanSub({ ...sub, endpoint });
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.equal(at(ok)().endpoint, ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com/x', 'https://localhost/x', 'https://169.254.169.254/x', 'https://[::1]/x', 'https://notify.windows.com.evil.test/', 'nonsense', undefined]) assert.throws(at(bad), /push/, String(bad));
  assert.throws(() => cleanSub({ ...sub, keys: { ...sub.keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') } }), /subscription/); // not a point on the curve
  assert.throws(() => cleanSub({ ...sub, keys: { ...sub.keys, auth: 'short' } }), /subscription/);
});

for (const [name, open] of [['one process, files', files], ['Vercel, Redis and Queues', vercel]]) {
  const run = (what, fn) => test(`${name}: ${what}`, async () => { const s = await open(); try { await fn(s); } finally { await s.close(); } });
  const list = (...ms) => ms.map((x) => ({ at: Date.now() + x, data: words(x) }));

  run('each end rings once, on time, with words the server can’t read', async (s) => {
    const b = browser(), ends = list(700, 1500, 2600), r = await s.post({ timer: id(), sub: b.sub, ends, now: Date.now() });
    assert.equal(r.code, 200); assert.ok(r.out.gen); assert.equal((await s.get('/api/push')).key, signer(KEY, 'x').publicKey);
    await until(() => out.pushes.length === 3); await wait(300); assert.equal(out.pushes.length, 3);
    out.pushes.forEach((p, i) => {
      const m = b.read(p.body); assert.deepEqual(m, { id: `${r.out.gen}.${i}`, gen: r.out.gen, data: ends[i].data });
      assert.ok(p.at >= ends[i].at && p.at - ends[i].at < 400, `${p.at - ends[i].at} ms late`);
      assert.equal(p.url, b.sub.endpoint); assert.equal(p.redirect, 'manual'); assert.equal(p.headers.urgency, 'high'); assert.equal(p.headers['content-encoding'], 'aes128gcm');
    });
  });
  run('a change replaces what was coming; none left means silence', async (s) => {
    const b = browser(), timer = id();
    await s.post({ timer, sub: b.sub, ends: list(600, 900) }); const two = await s.post({ timer, sub: b.sub, ends: list(1300) });
    await until(() => out.pushes.length === 1); assert.equal(b.read(out.pushes[0].body).gen, two.out.gen);
    await s.post({ timer, sub: b.sub, ends: list(500) }); assert.deepEqual((await s.post({ timer, ends: [] })).out, {}); assert.deepEqual(await s.records(), []);
    await wait(1500); assert.equal(out.pushes.length, 1);
  });
  run('another device takes over, and the old one can only take back its own', async (s) => {
    const phone = browser(), laptop = browser('updates.push.services.mozilla.com'), timer = id();
    const old = await s.post({ timer, sub: phone.sub, ends: list(700) }); await s.post({ timer, sub: laptop.sub, ends: list(900) });
    await s.post({ timer, ends: [], only: old.out.gen }); assert.equal((await s.records()).length, 1);
    await until(() => out.pushes.length === 1); await wait(300); assert.deepEqual(out.pushes.map((p) => p.url), [laptop.sub.endpoint]);
  });
  run('a browser that’s gone is dropped, and nothing more is sent to it', async (s) => {
    out.answer = () => 410; await s.post({ timer: id(), sub: browser().sub, ends: list(300, 900) });
    await until(() => out.pushes.length === 1); await wait(1500); assert.equal(out.pushes.length, 1); assert.deepEqual(await s.records(), []);
  });
  run('a push service having a bad minute doesn’t end the rest', async (s) => {
    const b = browser(); let n = 0; out.answer = () => (++n === 1 ? 503 : 201);
    const r = await s.post({ timer: id(), sub: b.sub, ends: list(300, 1400) });
    await until(() => out.pushes.some((p) => b.read(p.body).id === `${r.out.gen}.1`));
  });
  run('a phone whose clock is wrong still counts down right', async (s) => {
    const off = 5 * 60e3, b = browser(), t = Date.now(); await s.post({ timer: id(), sub: b.sub, now: t - off, ends: [{ at: t - off + 800, data: words('x') }] });
    await until(() => out.pushes.length); assert.ok(Math.abs(out.pushes[0].at - t - 800) < 400);
  });
  run('it takes only what the app sends', async (s) => {
    const b = browser(), timer = id(), ok = { timer, sub: b.sub, ends: list(5000) };
    for (const bad of [{ timer: 'short' }, { timer: '../../accounts/xxxxxxxxxxxxxxxx' }, { ends: null }, { ends: list(5000, 1000) }, { ends: list(-3600e3) }, { ends: list(21 * 3600e3) }, { ends: [{ at: 'soon', data: words(1) }] }, { ends: [{ at: Date.now(), data: '<b>hi</b> there, you people' }] }, { ends: [{ at: Date.now(), data: 'x'.repeat(1201) }] }, { ends: [null] }, { ends: list(...Array.from({ length: 41 }, (_, i) => i * 1000)) }, { sub: null }, { sub: { ...b.sub, endpoint: 'https://example.com/x' } }])
      assert.equal((await s.post({ ...ok, ...bad })).code, 400, JSON.stringify(bad).slice(0, 80));
    assert.deepEqual(await s.records(), []); assert.equal((await s.post({ ...ok, ends: list(5000), junk: 'x'.repeat(7e4) })).code, 413);
  });
  run('a subscription can only be used so often', async (s) => {
    const b = browser(); let last; for (let i = 0; i < 61; i++) last = await s.post({ timer: id(), sub: b.sub, ends: list(9e6) });
    assert.equal(last.code, 429); assert.equal((await s.post({ timer: id(), sub: browser().sub, ends: list(9e6) })).code, 200);
  });
}

test('one process: rings survive a restart, and one that’s long over is forgotten', async () => {
  const s = await files(); try {
    const b = browser(), r = await s.post({ timer: id(), sub: b.sub, ends: [300, 1000, 2000].map((x) => ({ at: Date.now() + x, data: words(x) })) });
    await until(() => out.pushes.length === 1); await wait(100); await s.restart(900); // the second one ends while it's down
    await until(() => out.pushes.length === 3); await wait(200); assert.deepEqual(out.pushes.map((p) => b.read(p.body).id), [0, 1, 2].map((i) => `${r.out.gen}.${i}`)); assert.deepEqual(await s.records(), []);
  } finally { await s.close(); }
});
test('Vercel: a message delivered twice doesn’t split the chain, and what’s stored is gone within a day', async () => {
  const s = await vercel(); try {
    const b = browser(), t = Date.now(); await s.post({ timer: id(), sub: b.sub, ends: [400, 1500, 2600].map((x) => ({ at: t + x, data: words(x) })) });
    const again = out.queue[0]; await until(() => out.pushes.length === 1); await bring(again);
    await until(() => out.queue.length === 3); await wait(1800); const ids = out.pushes.map((p) => b.read(p.body).id.split('.')[1]); assert.deepEqual(ids, ['0', '0', '1', '2']); // the app shows the same id once
    assert.ok(out.queue.every((m) => !m.body.includes('googleapis') && !m.body.includes(words('')))); assert.equal(out.queue.length, 3);
    await s.post({ timer: id(), sub: b.sub, ends: [{ at: Date.now() + 19.9 * 3600e3, data: words(1) }] });
    for (const [k, x] of data) if (k.startsWith('dyna:push:')) assert.ok(x.until && x.until - Date.now() < 864e5);
    assert.ok(out.queue.every((m) => m.delay < 864e5));
  } finally { await s.close(); }
});
test('Vercel: what it costs in Redis commands', async () => {
  const s = await vercel(); try {
    const b = browser(), timer = id(), ends = (x) => [{ at: Date.now() + x, data: words(x) }];
    await s.post({ timer, sub: b.sub, ends: ends(9e5) }); out.redis = []; await s.post({ timer, sub: b.sub, ends: ends(700) }); assert.deepEqual(out.redis, ['INCR', 'INCR', 'INCR', 'SET']);
    out.redis = []; await until(() => out.pushes.length); await wait(100); assert.deepEqual(out.redis, ['GET']);
    out.redis = []; await s.post({ timer, ends: [] }); assert.deepEqual(out.redis, ['INCR', 'INCR', 'DEL']);
  } finally { await s.close(); }
});
test('Vercel: the queue’s door takes nothing but the queue’s messages', async () => {
  const s = await vercel(); try {
    for (const req of [{ method: 'GET', headers: {} }, { method: 'POST', headers: {}, body: { timer: id() } }]) assert.equal((await call(s.app.push.fromQueue, req)).code, 400);
  } finally { await s.close(); }
});
test('without a key it’s off, and says so', async () => {
  const s = await files({ PUSH_KEY: '' }); try {
    assert.deepEqual(await s.get('/api/push'), { key: null }); assert.equal((await s.post({ timer: id(), ends: [] })).code, 501); assert.deepEqual(await s.get('/api/config'), { dynadoro: 1, google: false });
  } finally { await s.close(); }
});
