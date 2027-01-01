// Paying for hosted sync (docs/SYNC.md, "Paying for sync"). Off unless the Polar keys are set, so a server you run
// yourself never asks for money. Polar takes the payment and knows who has paid. We keep a note of its answer, and the
// webhook only tells us to ask again: a late, lost, repeated or made-up one can't change what the answer is.
const DAY = 864e5, MIN = 60e3, TRIAL_KEPT = 400 * DAY;
const GRACE = 3 * DAY;      // a renewal that's being retried, or Polar being down, doesn't stop anyone's sync
const ASK_AGAIN = 10 * MIN; // how often a plan that has run out is looked up at Polar
const KNOWN = 10 * MIN;     // how long an instance remembers that an account may write
const VERSION = '2026-10';  // Polar's API, pinned. Each version goes away about six months after it became current: server/README.md
export const PRICES = { year: '$30', month: '$3' };

export function createBilling({ store, env, publicURL, appURL, fail, count }) {
  const products = { year: env.POLAR_YEAR, month: env.POLAR_MONTH }, token = env.POLAR_TOKEN;
  const set = [token, products.year, products.month].filter(Boolean).length;
  if (set && set < 3) throw new Error('billing needs POLAR_TOKEN, POLAR_YEAR and POLAR_MONTH together');
  const on = set === 3, base = String(env.POLAR_URL || 'https://api.polar.sh').replace(/\/+$/, '');
  const trialDays = env.TRIAL_DAYS === undefined || env.TRIAL_DAYS === '' ? 14 : Math.max(0, +env.TRIAL_DAYS || 0);
  const guests = new Set(String(env.FREE_ACCOUNTS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
  const known = new Map();

  async function polar(method, path, body) {
    let res;
    try {
      res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'polar-version': VERSION, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    } catch (e) { throw fail(502, 'couldn’t reach the payment service, try again shortly'); }
    // A version of the API that's gone is a 404 as well, and mustn't read as "never paid".
    if (res.status === 404 && (await res.json().catch(() => null))?.error === 'ResourceNotFound') return null;
    if (!res.ok) { console.error('polar', method, path.replace(/(external\/|external_customer_id=).*/, '$1…'), res.status); throw fail(502, 'the payment service didn’t answer properly, try again shortly'); }
    return res.status === 204 ? {} : res.json();
  }

  // An account's record: { trial: when the trial ends, paid: paid up to, renews, customer: has been to the checkout,
  // due: a renewal failed and the card is being retried, asked: when Polar was last asked }. The trial's end is also kept by Google identity (scrambled), so deleting an
  // account and signing in again doesn't start another.
  async function record(account) {
    const p = await store.get('plans', account.id); if (p) return p;
    return store.lock(`plans/${account.id}`, async () => {
      const again = await store.get('plans', account.id); if (again) return again;
      const had = await store.get('trials', account.identity), trial = had ? had.trial : Date.now() + trialDays * DAY;
      if (!had) await store.put('trials', account.identity, { trial }, TRIAL_KEPT);
      const made = { trial, paid: 0, renews: false, due: false, customer: false, asked: 0 };
      await store.put('plans', account.id, made);
      return made;
    });
  }

  // What Polar says now. Under the lock, so an older answer can't be written over a newer one.
  const ask = (id) => store.lock(`plans/${id}`, async () => {
    const p = await store.get('plans', id); if (!p) return null;
    const state = await polar('GET', `/v1/customers/external/${encodeURIComponent(id)}/state`), now = Date.now();
    let paid = 0, renews = false, due = false;
    for (const s of (state && state.active_subscriptions) || []) {
      if (!Object.values(products).includes(s.product_id)) continue;
      const end = Date.parse(s.current_period_end), goesOn = !s.cancel_at_period_end;
      if (!(end > 0)) continue;
      if (end + (goesOn ? GRACE : 0) > paid) { paid = end + (goesOn ? GRACE : 0); renews = goesOn; }
    }
    // A failed renewal takes the subscription off that list while Polar retries the card, for three weeks. Its period has
    // already moved on by then, so the grace counts from the failure.
    if (state && paid <= now) {
      const late = await polar('GET', `/v1/subscriptions/?external_customer_id=${encodeURIComponent(id)}&status=past_due&limit=100`);
      for (const s of (late && late.items) || []) {
        if (!Object.values(products).includes(s.product_id)) continue;
        due = renews = true; paid = Math.max(paid, (Date.parse(s.past_due_at) || 0) + GRACE);
      }
    }
    const next = { ...p, paid, renews, due, asked: now };
    await store.put('plans', id, next);
    return next;
  });

  // `fresh`: someone has just been to the checkout, so don't wait the usual time before asking.
  async function current(account, fresh) {
    let p = await record(account); const now = Date.now();
    const ranOut = now > p.paid - (p.renews ? GRACE : 0);
    // Polar moves a subscription on to its next period 15 minutes before it charges for it, so an answer from that moment
    // can be wrong. The webhook puts it right, and if that's lost, asking once a day does.
    if (p.customer && now - p.asked > (!ranOut ? DAY : fresh ? 5000 : ASK_AGAIN)) {
      try { p = (await ask(account.id)) || p; } catch (e) { if (!e.status) throw e; } // not answering: what we knew stands
    }
    return p;
  }
  const free = (account) => !on || guests.has(String(account.email || '').toLowerCase());
  const look = (p, now = Date.now()) => (p.paid > now ? 'paid' : p.trial > now ? 'trial' : 'ended');

  async function plan(account, fresh) {
    if (free(account)) return { state: 'free' };
    const p = await current(account, fresh), state = look(p);
    return { state, until: state === 'paid' ? p.paid - (p.renews && !p.due ? GRACE : 0) : p.trial, renews: state === 'paid' && p.renews, due: !!p.due, customer: p.customer, prices: PRICES };
  }

  // May this account send changes? Nearly always yes, and then it costs nothing for ten minutes. A no is never
  // remembered, so paying works at once.
  async function mayWrite(id) {
    if (!on) return true;
    const now = Date.now(); if (known.get(id) > now) return true;
    const account = await store.get('accounts', id); if (!account) return true; // gone: the write finds that out itself
    let until = now + KNOWN;
    if (!free(account)) {
      const p = await current(account); if (look(p, now) === 'ended') return false;
      until = Math.min(until, Math.max(p.paid, p.trial));
    }
    if (known.size >= 1e4) known.clear();
    known.set(id, until);
    return true;
  }

  async function checkout(account, every) {
    if (!on) throw fail(501, 'this server doesn’t charge for sync');
    if (!Object.hasOwn(products, every)) throw fail(400, 'by the year or by the month');
    await count(`checkout ${account.id}`, 20, 60 * MIN);
    if (free(account)) throw fail(403, 'sync is free for this account');
    await record(account);
    const now = await ask(account.id); // straight from Polar, so nobody pays twice
    if (now && now.due) throw fail(403, 'your last payment didn’t go through. You can update your card under Manage');
    if (now && now.paid > Date.now()) throw fail(403, now.renews ? 'you’re already subscribed' : 'your subscription is still running. You can renew it under Manage');
    const made = await polar('POST', '/v1/checkouts/', { products: [products[every]], external_customer_id: account.id, customer_email: account.email || undefined, allow_trial: false, success_url: `${publicURL}/api/billing/done`, return_url: appURL });
    if (!made || !/^https?:\/\//.test(made.url || '')) throw fail(502, 'the payment service didn’t answer properly, try again shortly');
    await store.lock(`plans/${account.id}`, async () => { const p = await store.get('plans', account.id); if (p && !p.customer) await store.put('plans', account.id, { ...p, customer: true }); });
    return { url: made.url };
  }

  // Polar's own page for receipts, cards and cancelling.
  async function manage(account) {
    if (!on) throw fail(501, 'this server doesn’t charge for sync');
    await count(`manage ${account.id}`, 20, 60 * MIN);
    const made = await polar('POST', '/v1/customer-sessions/', { external_customer_id: account.id, return_url: appURL });
    if (!made || !/^https?:\/\//.test(made.customer_portal_url || '')) throw fail(404, 'there’s no subscription yet');
    return { url: made.customer_portal_url };
  }

  // Believed only as far as "look again": see the top of the file.
  async function hook(b) {
    const d = (b && b.data) || {}, id = d.external_id || (d.customer && d.customer.external_id);
    if (!on || typeof id !== 'string' || !/^[\w-]{10,40}$/.test(id) || !(await store.get('plans', id))) return;
    await count(`hook ${id}`, 60, 10 * MIN);
    await ask(id);
  }

  // Before an account goes: nobody keeps paying for one that's deleted. Throws if Polar can't be told, and then nothing
  // should be deleted.
  async function leave(account) {
    const p = on && (await store.get('plans', account.id)); if (!p) return;
    if (p.customer) await polar('DELETE', `/v1/customers/external/${encodeURIComponent(account.id)}`);
    await store.del('plans', account.id); known.delete(account.id);
  }

  return { on, trialDays, plan, mayWrite, checkout, manage, hook, leave };
}
