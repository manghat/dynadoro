// Paying for sync, against a pretend Polar: the trial, the checkout, the gate, and what the apps do when it ends.
// `node --test tests/billing.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const onEdge = process.env.STORE === 'edge'; let createApp;
test.before(async () => { ({ createApp } = await import(onEdge ? './edge-server.mjs' : '../server/server.mjs')); });
const C = createRequire(import.meta.url)('../web/sync/client.js');
const DAY = 864e5, listen = (s) => new Promise((ok) => s.listen(0, () => ok(`http://localhost:${s.address().port}`)));

async function world(t, extra = {}) {
  const w = { who: 'ann', subs: {}, asked: [], down: false };
  const google = createServer(async (req, res) => { for await (const _ of req); res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify({ aud: 'client', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, sub: w.who, email: `${w.who}@example.com` })).toString('base64url')}.x` })); });
  const polar = createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c; const body = s ? JSON.parse(s) : null; w.asked.push({ m: req.method, url: req.url, body, auth: req.headers.authorization, version: req.headers['polar-version'] });
    const say = (code, out) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(out ? JSON.stringify(out) : ''); };
    if (w.down) return say(500, {});
    const id = (/\/external\/([^/]+)/.exec(req.url) || [])[1];
    if (w.retired) return say(404, { detail: 'Not Found' }); // how the real one answers a version it no longer has
    const none = { error: 'ResourceNotFound', detail: 'Not found' }, q = new URL(req.url, 'http://x').searchParams;
    if (req.url.startsWith('/v1/subscriptions/?')) return say(200, { items: (w.subs[q.get('external_customer_id')] || []).filter((s) => s.status === q.get('status')) });
    if (req.method === 'GET') return w.subs[id] ? say(200, { external_id: id, active_subscriptions: w.subs[id].filter((s) => s.status === 'active') }) : say(404, none); // a past-due one isn't listed
    if (req.method === 'DELETE') { const had = w.subs[id]; delete w.subs[id]; return had ? say(204) : say(404, none); }
    if (req.url === '/v1/checkouts/') return say(201, { url: 'https://polar.example/pay' });
    return say(201, { customer_portal_url: 'https://polar.example/portal' });
  });
  const dir = await mkdtemp(join(tmpdir(), 'dyna-pay-')), http = createServer();
  const token = await listen(google), pay = await listen(polar); w.base = await listen(http);
  const env = { DATA_DIR: dir, PUBLIC_URL: w.base, GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 's', GOOGLE_TOKEN_URL: token, POLAR_TOKEN: 'tok', POLAR_YEAR: 'py', POLAR_MONTH: 'pm', POLAR_URL: pay, ...extra };
  let handler, app; w.restart = async () => { app = await createApp(env); handler = app.handler; }; await w.restart();
  http.on('request', (q, r) => handler(q, r));
  t.after(async () => { for (const s of [google, polar, http]) { s.closeAllConnections(); s.close(); } await app.close?.(); await rm(dir, { recursive: true, force: true }); });
  // Changes what's on the server's disk, and starts it again so nothing is remembered.
  w.edit = async (kind, fn) => { if (onEdge) await app.edit(kind, fn); else for (const n of await readdir(join(dir, kind))) { const f = join(dir, kind, n); await writeFile(f, JSON.stringify(fn(JSON.parse(await readFile(f, 'utf8'))))); } await w.restart(); };
  w.list = (kind) => onEdge ? app.list(kind) : readdir(join(dir, kind)).catch(() => []);
  w.sub = (d, more = {}) => { w.subs[d.sync.account().id] = [{ product_id: 'py', status: 'active', current_period_end: new Date(Date.now() + 365 * DAY).toISOString(), cancel_at_period_end: false, ...more }]; };
  w.hook = (id) => fetch(`${w.base}/api/billing/hook`, { method: 'POST', body: JSON.stringify({ type: 'customer.state_changed', data: { external_id: id, active_subscriptions: [{ product_id: 'py' }] } }) });
  w.device = (text) => {
    const d = { docs: text ? { p: { kind: 'plan', name: 'Today', text } } : {}, notes: [], saved: null, calls: [] };
    const host = { pages: () => structuredClone(d.docs), order: () => Object.keys(d.docs), extras: () => ({ settings: {}, wins: { day: '', n: 0 }, pomoStreak: 0, run: null }), apply: (v) => { d.docs = structuredClone(v.pages); }, page: (id) => (d.docs[id] ? { ...d.docs[id] } : null), applyPage: (id, p) => Object.assign(d.docs[id], p), addPage: (p) => { d.docs.g = { ...p }; return 'g'; }, branch: () => true, title: (_, line) => line, untouched: () => false, busy: () => false, backup() {}, changed() {}, note: (x) => d.notes.push(x) };
    d.sync = C.createSync({ host, server: w.base, storage: { get: () => d.saved, set: (s) => { d.saved = s; } }, fetch: (u, o) => { d.calls.push(`${o.method} ${String(u).replace(w.base, '')}`); return fetch(u, o); } });
    d.old = () => { const s = JSON.parse(d.saved); s.account.planAt = 0; d.saved = JSON.stringify(s); d.sync.reload(); }; // time for another look at the plan
    return d;
  };
  w.signIn = async (d) => {
    const go = await fetch(await d.sync.signInUrl('web'), { redirect: 'manual' }), state = new URL(go.headers.get('location')).searchParams.get('state');
    const back = await fetch(`${w.base}/api/auth/callback?code=c&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
    if (!back.headers.get('location')) return back.text();
    await d.sync.redeem(back.headers.get('location').split('#auth=')[1]); return '';
  };
  w.expire = () => w.edit('plans', (p) => ({ ...p, trial: Date.now() - 1000 }));
  return w;
}

test('a server without the keys never charges', async (t) => {
  const w = await world(t, { POLAR_TOKEN: '', POLAR_YEAR: '', POLAR_MONTH: '' }), d = w.device('Write - 20'); await w.signIn(d);
  assert.equal(d.sync.account().plan, null); assert.equal(d.sync.status().error, '');
  assert.equal((await (await fetch(`${w.base}/api/config`)).json()).billing, undefined);
  assert.deepEqual(await w.list('plans'), []); assert.equal(w.asked.length, 0);
});
// (The Worker has no start: it refuses every request instead.)
test('half the keys is a mistake, said at the start', { skip: onEdge }, async () => {
  await assert.rejects(createApp({ DATA_DIR: join(tmpdir(), 'dyna-none'), POLAR_TOKEN: 'x', POLAR_YEAR: '', POLAR_MONTH: '' }), /billing needs/);
});
test('the trial: 14 days, syncing, and Polar hears nothing of it', async (t) => {
  const w = await world(t), d = w.device('Write - 20'); await w.signIn(d);
  const p = d.sync.account().plan; assert.equal(p.state, 'trial'); assert.ok(Math.abs(p.until - Date.now() - 14 * DAY) < 60e3);
  assert.equal(C.planWords(p).title, '14 days left of your trial'); assert.equal(d.sync.status().error, ''); assert.equal(w.asked.length, 0);
});
test('when it ends: writes stop, pages stay, a new device can still read, and the server is left alone', async (t) => {
  const w = await world(t), d = w.device('Write - 20'); await w.signIn(d); await w.expire();
  d.docs.p.text = 'Write - 30'; await d.sync.sync();
  assert.match(d.sync.status().error, /Sync has stopped/); assert.ok(d.sync.account()); assert.equal(d.docs.p.text, 'Write - 30');
  await d.sync.sync(); await d.sync.sync(); d.calls.length = 0;
  for (let i = 0; i < 5; i++) await d.sync.sync();
  assert.deepEqual(d.calls, []); assert.equal(d.sync.quiet(), false);
  const e = w.device(); await w.signIn(e); assert.ok(await e.sync.enterKey(d.sync.recoveryKey()));
  assert.equal(e.docs.p.text, 'Write - 20');
});
test('a device that isn’t ringing rings again once sync has stopped', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d);
  const s = JSON.parse(d.saved); s.ringer = 'another'; d.saved = JSON.stringify(s); d.sync.reload(); assert.equal(d.sync.quiet(), true);
  await w.expire(); d.old(); await d.sync.sync(); assert.equal(d.sync.quiet(), false);
});
test('live links go on without a plan', async (t) => {
  const w = await world(t), d = w.device('Write - 20'); await w.signIn(d); const url = await d.sync.share('p'); await d.sync.sync(); await w.expire(); d.old(); await d.sync.sync();
  d.docs.p.text = 'Write - 45'; await d.sync.sync();
  const l = C.readLink(url.split('#p=')[1]), room = await (await fetch(`${l.s}/api/rooms/${l.r}`)).json();
  assert.equal((await C.open(l.k, room.data)).text, 'Write - 45');
});
test('a line edited together waits while sync has stopped, and both sides’ words meet after paying', async (t) => {
  const w = await world(t), d = w.device('Plan\n  Copy\n    Hero\nMine'), g = w.device(); await w.signIn(d);
  const url = await d.sync.shareLine('p', 1), settle = async () => { for (let i = 0; i < 4; i++) { await d.sync.sync().catch(() => {}); await g.sync.sync(); } };
  await settle(); await g.sync.join(url.split('#p=')[1]); await settle(); assert.equal(g.docs.g.text, 'Copy\n  Hero');
  await w.expire(); d.docs.p.text = d.docs.p.text.replace('Hero', 'Hero\n    Owner'); d.sync.follow(); g.docs.g.text += '\n  Guest'; await settle();
  assert.equal(d.sync.account().plan.state, 'ended'); assert.match(d.docs.p.text, /Owner/); assert.match(g.docs.g.text, /Guest/); assert.doesNotMatch(g.docs.g.text, /Mine/);
  await d.sync.checkout('year'); w.sub(d); await w.hook(d.sync.account().id); d.old(); await settle();
  for (const x of [d.docs.p.text, g.docs.g.text]) for (const word of ['Hero', 'Owner', 'Guest']) assert.equal(x.split(word).length, 2, `${word} in ${x}`);
  assert.doesNotMatch(g.docs.g.text, /Mine/);
});
for (const when of ['just before sync stops', 'after it has stopped']) test(`a line shared ${when} goes both ways without a plan`, async (t) => {
  const w = await world(t), d = w.device('Plan\n  Copy\n    Hero'), g = w.device(); await w.signIn(d); await w.expire();
  const settle = async () => { for (let i = 0; i < 4; i++) { await d.sync.sync().catch(() => {}); await g.sync.sync(); } };
  if (when.startsWith('after')) { d.docs.p.text += '\nMore'; await settle(); assert.equal(d.sync.account().plan.state, 'ended'); }
  const url = await d.sync.shareLine('p', 1); await settle(); assert.equal(d.sync.account().plan.state, 'ended');
  await g.sync.join(url.split('#p=')[1]); g.docs.g.text += '\n  Guest'; await settle(); assert.match(d.docs.p.text, /Guest/);
  d.docs.p.text = d.docs.p.text.replace('Hero', 'Hero by me'); d.sync.follow(); await settle(); assert.match(g.docs.g.text, /Hero by me/);
  await d.sync.checkout('year'); w.sub(d); await w.hook(d.sync.account().id); d.old(); await settle(); // the account takes it over
  g.docs.g.text += '\n  Later'; await settle(); assert.match(d.docs.p.text, /Later/); assert.equal(d.docs.p.text.split('Guest').length, 2);
});
test('paying: the checkout, then what was written meanwhile goes out', async (t) => {
  const w = await world(t), d = w.device('Write - 20'); await w.signIn(d); await w.expire(); d.docs.p.text = 'Write - 30'; d.old(); await d.sync.sync();
  assert.equal(await d.sync.checkout('year'), 'https://polar.example/pay');
  const made = w.asked.find((x) => x.url === '/v1/checkouts/'); assert.deepEqual(made.body.products, ['py']); assert.equal(made.body.external_customer_id, d.sync.account().id); assert.equal(made.body.allow_trial, false); assert.equal(made.auth, 'Bearer tok'); assert.equal(made.version, '2026-10');
  w.sub(d); assert.equal((await w.hook(d.sync.account().id)).status, 202);
  d.old(); await d.sync.sync();
  assert.equal(d.sync.account().plan.state, 'paid'); assert.equal(d.sync.status().error, ''); assert.equal(d.notes.length, 1);
  const e = w.device(); await w.signIn(e); await e.sync.enterKey(d.sync.recoveryKey()); assert.equal(e.docs.p.text, 'Write - 30');
  await assert.rejects(d.sync.checkout('month'), /already subscribed/);
});
test('paying works without the webhook', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('month');
  w.sub(d, { product_id: 'pm' }); await w.edit('plans', (p) => ({ ...p, asked: 0 })); d.old(); await d.sync.sync();
  assert.equal(d.sync.account().plan.state, 'paid');
});
test('a made-up webhook changes nothing', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire();
  await w.hook(d.sync.account().id); await w.hook('nobody-at-all-here'); d.old(); await d.sync.sync();
  assert.equal(d.sync.account().plan.state, 'ended');
});
test('another product of ours isn’t sync', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); w.sub(d, { product_id: 'mug' }); await w.hook(d.sync.account().id); d.old(); await d.sync.sync();
  assert.equal(d.sync.account().plan.state, 'ended');
});
test('cancelled: until the day it was paid to. Renewing late or Polar down: three days’ grace', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('year');
  const end = Date.now() + 5 * DAY; w.sub(d, { cancel_at_period_end: true, current_period_end: new Date(end).toISOString() }); await w.hook(d.sync.account().id); d.old(); await d.sync.sync();
  let p = d.sync.account().plan; assert.equal(p.renews, false); assert.equal(p.until, end); assert.match(C.planWords(p).sub, /^Ends on/);
  w.sub(d, { current_period_end: new Date(Date.now() - DAY).toISOString() }); await w.hook(d.sync.account().id); w.down = true; await w.edit('plans', (x) => ({ ...x, asked: 0 })); d.old(); await d.sync.sync();
  assert.equal(d.sync.account().plan.state, 'paid'); assert.equal(d.sync.status().error, '');
});
test('a renewal that fails: three days, then it stops, and nobody is sold a second subscription', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('year');
  const look = async (failed) => { w.sub(d, { status: 'past_due', past_due_at: new Date(failed).toISOString() }); await w.hook(d.sync.account().id); d.old(); await d.sync.sync(); return d.sync.account().plan; };
  const failed = Date.now() - DAY; let p = await look(failed);
  assert.equal(p.state, 'paid'); assert.equal(p.due, true); assert.equal(p.until, failed + 3 * DAY); assert.match(C.planWords(p).title, /didn’t go through/);
  await assert.rejects(d.sync.checkout('year'), /update your card/);
  p = await look(Date.now() - 4 * DAY); assert.equal(p.state, 'ended'); assert.equal(C.planWords(p).buy, false); assert.equal(C.planWords(p).manage, true);
  await assert.rejects(d.sync.checkout('year'), /update your card/);
  w.sub(d); await w.hook(d.sync.account().id); d.old(); await d.sync.sync(); p = d.sync.account().plan; assert.equal(p.state, 'paid'); assert.equal(p.due, false);
});
test('a card put right under Manage is noticed as soon as a payment is, in the three days and after them', async (t) => {
  for (const days of [1, 4]) {
    const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('year');
    const s = JSON.parse(d.saved); s.account.buying = 0; d.saved = JSON.stringify(s); d.sync.reload(); // that was a year ago
    w.sub(d, { status: 'past_due', past_due_at: new Date(Date.now() - days * DAY).toISOString() }); await w.hook(d.sync.account().id); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.due, true);
    assert.match(await d.sync.manage(), /portal/); await d.sync.sync(); assert.equal(d.sync.account().plan.due, true); assert.equal(d.notes.length, 0);
    d.docs.p.text = 'a and more'; w.sub(d); const real = Date.now; Date.now = () => real() + 16e3; // no webhook, and 16 seconds later
    try { await d.sync.sync(); } finally { Date.now = real; }
    assert.equal(d.sync.account().plan.due, false); assert.equal(d.sync.account().plan.state, 'paid'); assert.equal(d.notes.length, 1); assert.equal(d.sync.status().error, '');
  }
});
test('a visit to the checkout or Manage is remembered when the state is read again meanwhile', async (t) => {
  const w = await world(t), d = w.device('a'), kept = () => JSON.parse(d.saved).account; await w.signIn(d);
  let go = d.sync.checkout('year'); d.sync.reload(); await go; assert.ok(kept().buying);
  w.sub(d, { status: 'past_due', past_due_at: new Date(Date.now() - DAY).toISOString() }); await w.expire(); await w.hook(d.sync.account().id); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.due, true);
  const s = JSON.parse(d.saved); s.account.buying = 0; d.saved = JSON.stringify(s); d.sync.reload();
  go = d.sync.manage(); d.sync.reload(); await go; assert.ok(kept().buying);
});
test('a renewal that fails after Polar said it was paid is found without the webhook, within a day', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('year'); w.sub(d); await w.hook(d.sync.account().id);
  w.sub(d, { status: 'past_due', past_due_at: new Date(Date.now() - 4 * DAY).toISOString() }); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.state, 'paid');
  await w.edit('plans', (p) => ({ ...p, asked: Date.now() - DAY - 1000 })); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.state, 'ended');
});
test('a retired version of Polar’s API isn’t “never paid”', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.expire(); await d.sync.checkout('year'); w.sub(d); const id = d.sync.account().id; await w.hook(id);
  w.retired = true; await w.hook(id); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.state, 'paid');
  await assert.rejects(d.sync.deleteAccount()); assert.equal((await w.list('accounts')).length, 1);
});
test('deleting the account cancels first, and deletes nothing if it can’t', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await d.sync.checkout('year'); w.sub(d); const id = d.sync.account().id;
  w.down = true; await assert.rejects(d.sync.deleteAccount()); assert.equal((await w.list('vaults')).length, 1); assert.ok(d.sync.account());
  w.down = false; await d.sync.deleteAccount(); assert.equal(w.subs[id], undefined); assert.deepEqual([await w.list('vaults'), await w.list('accounts'), await w.list('plans')], [[], [], []]);
});
test('deleting and signing in again doesn’t start another trial', async (t) => {
  const w = await world(t), d = w.device('a'); await w.signIn(d); await w.edit('trials', () => ({ trial: Date.now() - 1000 })); await d.sync.deleteAccount();
  await w.signIn(d); d.old(); await d.sync.sync(); assert.equal(d.sync.account().plan.state, 'ended');
});
test('accounts on the guest list don’t pay', async (t) => {
  const w = await world(t, { FREE_ACCOUNTS: 'bo@x.com, Ann@Example.com' }), d = w.device('a'); await w.signIn(d); assert.equal(d.sync.account().plan, null); await assert.rejects(d.sync.checkout('year'), /free/);
});
test('full: nobody new, and everyone who’s in stays in', async (t) => {
  const w = await world(t, { ACCOUNTS_MAX: '1' }), d = w.device('a'); await w.signIn(d);
  w.who = 'bob'; assert.match(await w.signIn(w.device('b')), /Sync is full for now/); assert.equal((await w.list('accounts')).length, 1);
  w.who = 'ann'; assert.equal(await w.signIn(w.device()), '');
});
test('two devices signing in at once share one trial', async (t) => {
  const w = await world(t), a = w.device('a'), b = w.device('b'); await Promise.all([w.signIn(a), w.signIn(b)]);
  assert.equal((await w.list('accounts')).length, 1); assert.equal(a.sync.account().plan.until, b.sync.account().plan.until);
});
