// Rings a device whose app is closed, through Web Push (docs/SYNC.md, server/README.md "Push"). Plain Node, no
// dependencies. The app sends the times its next blocks end, each with words this server can't read, and the server
// sends each on at its time. Nothing here outlives a day.
//
// A plan of rings is one record, `push/<timer>`: { gen, sub, ends: [{ at, data }], i }. Every change to a timer replaces
// the whole record under a new `gen`, so a wake-up for an older one finds that it's out of date and does nothing.
// Only one wake-up waits at a time: a ring sets off the next. What waits is either a timer in this process (the
// records are on disk, so they're picked up after a restart) or a delayed message in Vercel Queues.
import { createCipheriv, createECDH, createHash, createPrivateKey, hkdfSync, randomBytes, sign as signWith } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN = 60e3, HOUR = 36e5;
const ENDS_MAX = 40, AHEAD = 20 * HOUR, DATA_MAX = 1200, BODY_MAX = 6e4;
const STALE = 5 * MIN;     // a ring this late is no use to anyone
const HOLD = 10 * 60;      // seconds the push service keeps trying a phone with no signal (the app says when it's late)
const RETRY = 10e3, TRIES = 5;
export const TOPIC = 'dynadoro-rings';

const sha = (s) => createHash('sha256').update(s).digest('base64url');
const fail = (status, message) => Object.assign(new Error(message), { status });
const bytes = (s, n) => { const b = typeof s === 'string' && /^[\w-]+=*$/.test(s) ? Buffer.from(s, 'base64url') : null; return b && b.length === n ? b : null; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The browser makers' push services. A subscription is an address a client picks and this server then calls, so
// anything else is refused: no other host, no port, no redirects.
const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com|([\w-]+\.)+push\.apple\.com)$/;
export function cleanSub(s) {
  let u; try { u = new URL(s.endpoint); } catch (e) { throw fail(400, 'no push subscription'); }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !SERVICES.test(u.hostname) || u.href.length > 1000) throw fail(400, 'not a push service this server knows');
  const p256dh = bytes(s.keys && s.keys.p256dh, 65), auth = bytes(s.keys && s.keys.auth, 16);
  try { const e = createECDH('prime256v1'); e.generateKeys(); e.computeSecret(p256dh); if (!auth) throw 0; } catch (e) { throw fail(400, 'no push subscription'); }
  return { endpoint: u.href, p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') };
}

// ─── Web Push: the message is encrypted for one browser (RFC 8291, 8188) and signed by this server (VAPID, RFC 8292) ───
const hkdf = (salt, key, info, n) => Buffer.from(hkdfSync('sha256', key, salt, info, n));
/** `known` fixes the random parts, to check this against the example in RFC 8291. */
export function encrypt(sub, text, known = {}) {
  const theirs = Buffer.from(sub.p256dh, 'base64url'), salt = known.salt || randomBytes(16), e = createECDH('prime256v1');
  if (known.key) e.setPrivateKey(known.key); else e.generateKeys();
  const ours = e.getPublicKey(), shared = e.computeSecret(theirs);
  const ikm = hkdf(Buffer.from(sub.auth, 'base64url'), shared, Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const c = createCipheriv('aes-128-gcm', hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(5); size.writeUInt32BE(4096); size[4] = ours.length;
  return Buffer.concat([salt, size, ours, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}
export const newKey = () => { const e = createECDH('prime256v1'); e.generateKeys(); const k = e.getPrivateKey(); return Buffer.concat([Buffer.alloc(32 - k.length), k]).toString('base64url'); };
export function signer(key, contact) {
  const d = bytes(key, 32); if (!d) throw new Error('PUSH_KEY isn’t a push key: make one with `node server/push.mjs`');
  const e = createECDH('prime256v1'); e.setPrivateKey(d);
  const pub = e.getPublicKey(), jwk = { kty: 'EC', crv: 'P-256', d: key, x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') };
  const priv = createPrivateKey({ key: jwk, format: 'jwk' }), part = (x) => Buffer.from(JSON.stringify(x)).toString('base64url'), made = new Map();
  return {
    publicKey: pub.toString('base64url'),
    // One token serves a push service for hours; Apple asks senders not to make them more often than hourly.
    header(origin, now = Date.now()) {
      let t = made.get(origin);
      if (!t || now > t.until) {
        const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: origin, exp: Math.floor((now + 12 * HOUR) / 1000), sub: contact })}`;
        t = { until: now + 10 * HOUR, value: `${head}.${signWith('sha256', Buffer.from(head), { key: priv, dsaEncoding: 'ieee-p1363' }).toString('base64url')}` };
        if (made.size > 200) made.clear();
        made.set(origin, t);
      }
      return `vapid t=${t.value}, k=${this.publicKey}`;
    },
  };
}

// ─── Vercel Queues: a message that arrives after a delay, in whole seconds ───
// The two calls of its HTTP API this needs (vercel.com/docs/queues/api). A function's own identity token comes with
// every request to it. Messages carry an id and a time, never an address or anyone's words.
export function vercelQueue(env = process.env) {
  const call = async (req, region, method, path, headers, body) => {
    const token = req.headers['x-vercel-oidc-token'] || env.VERCEL_OIDC_TOKEN;
    if (!token) throw new Error('push: no Vercel identity token on this request');
    const res = await fetch(`https://${region}.vercel-queue.com/api/v3/topic/${TOPIC}${path}`, { method, body, signal: AbortSignal.timeout(10e3),
      headers: { authorization: `Bearer ${token}`, ...(env.VERCEL_DEPLOYMENT_ID ? { 'vqs-deployment-id': env.VERCEL_DEPLOYMENT_ID } : {}), ...headers } });
    if (!res.ok) throw new Error(`queue: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  };
  return {
    // Whole seconds, rounded down: the ring waits out the rest. A ring can be delivered twice, and the key then keeps it
    // from setting off the next one twice. It costs double, so the first, which nothing repeats, goes without.
    send(msg, req) {
      const delay = Math.max(0, Math.floor((msg.at - Date.now()) / 1000));
      return call(req, env.VERCEL_REGION || 'iad1', 'POST', '', { 'content-type': 'application/json', 'vqs-delay-seconds': String(delay), 'vqs-retention-seconds': String(delay + 900), ...(msg.i ? { 'vqs-idempotency-key': `${msg.gen}.${msg.i}` } : {}) }, JSON.stringify(msg));
    },
    done(req) {
      const h = req.headers, region = /^[a-z]{2,5}\d{1,2}$/.test(h['ce-vqsregion'] || '') ? h['ce-vqsregion'] : env.VERCEL_REGION || 'iad1';
      return call(req, region, 'DELETE', `/consumer/${encodeURIComponent(h['ce-vqsconsumergroup'])}/lease/${encodeURIComponent(h['ce-vqsreceipthandle'])}`, {});
    },
  };
}

/** `queue`: where wake-ups wait. Without one they wait in this process, so `store` has to be this process's own. */
export function createPush({ store, env, contact, queue, limit, count, body }) {
  const who = env.PUSH_KEY ? signer(env.PUSH_KEY, env.PUSH_CONTACT || contact) : null;
  const waiting = new Map(); // this process's wake-ups, by timer
  // One process changes a record in place, so it takes turns. With a queue records are only ever replaced whole.
  const turn = (timer, fn) => (queue ? fn() : store.lock(`push/${timer}`, fn));
  const stop = (timer) => { clearTimeout(waiting.get(timer)); waiting.delete(timer); };

  async function wake(msg, req) {
    if (queue) return queue.send(msg, req);
    stop(msg.timer);
    const t = setTimeout(() => {
      if (waiting.get(msg.timer) === t) waiting.delete(msg.timer);
      ring(msg).catch((e) => console.error('push:', e));
    }, Math.max(0, msg.at - Date.now()));
    t.unref?.(); waiting.set(msg.timer, t);
  }

  /** → 'sent', 'gone' (this browser doesn't want it any more), 'refused' or 'later'. */
  async function deliver(sub, text) {
    let status = 0;
    try {
      const res = await fetch(sub.endpoint, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10e3), body: encrypt(sub, text),
        // One topic: a ring still waiting for a phone with no signal is replaced by the next one.
        headers: { authorization: who.header(new URL(sub.endpoint).origin), ttl: String(HOLD), urgency: 'high', topic: 'dynadoro-run', 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream' },
      });
      status = res.status; await res.body?.cancel();
    } catch (e) { return 'later'; }
    if (status >= 200 && status < 300) return 'sent';
    if (status === 404 || status === 410) return 'gone';
    if (status === 429 || status >= 500) return 'later';
    console.error(`push: ${new URL(sub.endpoint).hostname} said ${status}`);
    return 'refused';
  }

  async function ring({ timer, gen, i, at }, req) {
    if (at > Date.now()) await sleep(Math.min(at - Date.now(), 2000));
    const rec = await store.get('push', timer);
    if (!rec || rec.gen !== gen) return; // paused, moved or ended meanwhile
    const end = rec.ends[i]; if (!end) return;
    const send = () => deliver(rec.sub, JSON.stringify({ id: `${gen}.${i}`, gen, data: end.data }));
    let got = Date.now() - end.at > STALE ? 'late' : await send();
    const same = async () => { const now = await store.get('push', timer); return now && now.gen === gen ? now : null; };
    const drop = () => turn(timer, async () => { if (await same()) { stop(timer); await store.del('push', timer); } });
    if (got === 'gone') return drop();
    // The next one is set off before this one is tried again, so a push service having a bad minute can't end the chain.
    let next = i + 1; while (next < rec.ends.length && Date.now() - rec.ends[next].at > STALE) next++;
    const more = next < rec.ends.length, msg = more && { timer, gen, i: next, at: rec.ends[next].at };
    if (queue) {
      if (more) await queue.send(msg, req);
      if (got === 'later') throw Object.assign(new Error('push service unavailable'), { again: true }); // the queue brings it back
      return; // Redis throws the record out by itself
    }
    if (more) await turn(timer, async () => { const now = await same(); if (now) { await store.put('push', timer, { ...now, i: next }); await wake(msg); } });
    for (let n = 0; got === 'later' && n < TRIES; n++) {
      await sleep(RETRY);
      if (!(await same()) || (more && Date.now() >= msg.at)) return;
      got = await send();
    }
    if (!more || got === 'gone') await drop();
  }

  async function plan(req) {
    if (!who) throw fail(501, 'this server doesn’t send notifications');
    await limit(req, 'push', 300, 10 * MIN);
    const b = await body(req, BODY_MAX), timer = b.timer;
    if (typeof timer !== 'string' || !/^[\w-]{22,64}$/.test(timer) || !Array.isArray(b.ends) || b.ends.length > ENDS_MAX) throw fail(400, 'not a list of times');
    // Nothing to ring: forget what was there. `only` names one plan, for a device that isn't the one in charge now.
    if (!b.ends.length) {
      await turn(timer, async () => {
        if (b.only !== undefined) { const rec = await store.get('push', timer); if (!rec || rec.gen !== b.only) return; }
        stop(timer); await store.del('push', timer);
      });
      return { out: {} };
    }
    const sub = cleanSub(b.sub || {}), now = Date.now();
    // A phone whose clock is wrong still counts down right: go by how far off it is.
    const off = Number.isFinite(b.now) && Math.abs(now - b.now) > 2000 ? now - b.now : 0;
    let last = now - MIN;
    const ends = b.ends.map((e) => {
      const at = Math.round(e && e.at + off);
      if (!Number.isFinite(at) || at < last || at > now + AHEAD) throw fail(400, 'not a list of times');
      if (typeof e.data !== 'string' || !/^[\w-]{20,}$/.test(e.data) || e.data.length > DATA_MAX) throw fail(400, 'no data');
      last = at; return { at, data: e.data };
    });
    await count(`push ${sha(sub.endpoint)}`, 60, 10 * MIN);
    const gen = randomBytes(12).toString('base64url');
    await turn(timer, async () => {
      stop(timer);
      await store.put('push', timer, { gen, sub, ends, i: 0 }, last - now + 15 * MIN);
      await wake({ timer, gen, i: 0, at: ends[0].at }, req);
    });
    return { out: { gen } };
  }

  return {
    on: !!who,
    async api(req, method) {
      if (method === 'GET') return { out: { key: who ? who.publicKey : null } };
      if (method === 'POST') return plan(req);
      throw fail(404, 'no such thing');
    },
    /** After a restart: pick up what was waiting, and forget what's over. */
    async start() {
      if (!who || queue) return;
      for (const timer of await store.list('push')) await turn(timer, async () => {
        const rec = await store.get('push', timer); if (!rec || waiting.has(timer)) return;
        let i = rec.i; while (i < rec.ends.length && Date.now() - rec.ends[i].at > STALE) i++;
        if (i < rec.ends.length) await wake({ timer, gen: rec.gen, i, at: rec.ends[i].at }); else await store.del('push', timer);
      });
    },
    /** A message from the queue. Any answer but 200 has it delivered again. */
    async fromQueue(req, res) {
      let code = 200;
      try {
        if (!who || !queue || req.method !== 'POST' || req.headers['ce-type'] !== 'com.vercel.queue.v2beta') code = 400;
        else { await ring(await body(req, 2000), req); await queue.done(req); }
      } catch (e) { code = 500; if (!e.again) console.error('push:', e); }
      res.writeHead(code, { 'content-type': 'application/json' }); res.end('{}');
    },
    close() { for (const t of [...waiting.keys()]) stop(t); },
  };
}

// `node server/push.mjs` makes a key.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(`PUSH_KEY=${newKey()}`);
