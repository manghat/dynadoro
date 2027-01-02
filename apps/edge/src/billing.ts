// Hosted sync billing (Polar API v2026-10) backed by Cloudflare D1.
// Mirrors server/billing.mjs semantics: 14-day trial, 3-day grace, past-due check, webhooks trigger re-ask.
import { countD1 } from "./crypto";
import { type AccountRow, DAY, type Env, fail, MIN, type PlanRow } from "./types";

const TRIAL_KEPT = 400 * DAY;
const GRACE = 3 * DAY;
const ASK_AGAIN = 10 * MIN;
const KNOWN = 10 * MIN;
const VERSION = "2026-10";
export const PRICES = { year: "$30", month: "$3" } as const;

export interface PlanState {
  state: "free" | "trial" | "paid" | "ended";
  until?: number;
  renews?: boolean;
  due?: boolean;
  customer?: boolean;
  prices?: typeof PRICES;
}

export interface BillingService {
  on: boolean;
  trialDays: number;
  plan(account: AccountRow, fresh: boolean): Promise<PlanState>;
  mayWrite(accountId: string): Promise<boolean>;
  checkout(account: AccountRow, every: unknown): Promise<{ url: string }>;
  manage(account: AccountRow): Promise<{ url: string }>;
  hook(body: Record<string, unknown>): Promise<void>;
  leave(account: AccountRow): Promise<void>;
}

const knownAllowed = new Map<string, number>();

export function clearBillingCache(): void {
  knownAllowed.clear();
}

export function createBilling(env: Env, publicURL: string, appURL: string): BillingService {
  const products = { year: env.POLAR_YEAR || "", month: env.POLAR_MONTH || "" };
  const token = env.POLAR_TOKEN || "";
  const set = [token, products.year, products.month].filter(Boolean).length;
  if (set && set < 3) throw new Error("billing needs POLAR_TOKEN, POLAR_YEAR and POLAR_MONTH together");
  const on = set === 3;
  const base = String(env.POLAR_URL || "https://api.polar.sh").replace(/\/+$/, "");
  const trialDays = env.TRIAL_DAYS === undefined || env.TRIAL_DAYS === "" ? 14 : Math.max(0, Number(env.TRIAL_DAYS) || 0);
  const guests = new Set(
    String(env.FREE_ACCOUNTS || "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

  async function polar(method: string, path: string, body?: unknown): Promise<Record<string, unknown> | null> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "polar-version": VERSION,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw fail(502, "couldn’t reach the payment service, try again shortly");
    }
    if (res.status === 404 && ((await res.json().catch(() => null)) as { error?: string } | null)?.error === "ResourceNotFound") {
      return null;
    }
    if (!res.ok) {
      console.error("polar", method, path.replace(/(external\/|external_customer_id=).*/, "$1…"), res.status);
      throw fail(502, "the payment service didn’t answer properly, try again shortly");
    }
    return res.status === 204 ? {} : ((await res.json()) as Record<string, unknown>);
  }

  async function record(account: AccountRow): Promise<PlanRow> {
    const existing = await env.DB.prepare(
      "SELECT account_id, trial, paid, renews, due, customer, asked FROM plans WHERE account_id = ?1",
    )
      .bind(account.id)
      .first<PlanRow>();
    if (existing) return existing;

    const now = Date.now();
    const trialRow = await env.DB.prepare("SELECT trial, expires_at FROM trials WHERE identity = ?1")
      .bind(account.identity)
      .first<{ trial: number; expires_at: number }>();

    let trial: number;
    if (trialRow && trialRow.expires_at > now) {
      trial = trialRow.trial;
    } else {
      trial = now + trialDays * DAY;
      await env.DB.prepare(
        "INSERT OR REPLACE INTO trials (identity, trial, expires_at) VALUES (?1, ?2, ?3)",
      )
        .bind(account.identity, trial, now + TRIAL_KEPT)
        .run();
      const reread = await env.DB.prepare("SELECT trial FROM trials WHERE identity = ?1")
        .bind(account.identity)
        .first<{ trial: number }>();
      if (reread) trial = reread.trial;
    }

    await env.DB.prepare(
      "INSERT OR IGNORE INTO plans (account_id, trial, paid, renews, due, customer, asked) VALUES (?1, ?2, 0, 0, 0, 0, 0)",
    )
      .bind(account.id, trial)
      .run();
    const row = await env.DB.prepare(
      "SELECT account_id, trial, paid, renews, due, customer, asked FROM plans WHERE account_id = ?1",
    )
      .bind(account.id)
      .first<PlanRow>();
    return row ?? { account_id: account.id, trial, paid: 0, renews: 0, due: 0, customer: 0, asked: 0 };
  }

  async function ask(accountId: string): Promise<PlanRow | null> {
    const p = await env.DB.prepare(
      "SELECT account_id, trial, paid, renews, due, customer, asked FROM plans WHERE account_id = ?1",
    )
      .bind(accountId)
      .first<PlanRow>();
    if (!p) return null;

    const state = await polar("GET", `/v1/customers/external/${encodeURIComponent(accountId)}/state`);
    const now = Date.now();
    let paid = 0;
    let renews = false;
    let due = false;
    const validProducts = Object.values(products);

    for (const s of ((state?.active_subscriptions as Array<Record<string, unknown>>) || [])) {
      if (!validProducts.includes(String(s.product_id || ""))) continue;
      const end = Date.parse(String(s.current_period_end || ""));
      const goesOn = !s.cancel_at_period_end;
      if (!(end > 0)) continue;
      if (end + (goesOn ? GRACE : 0) > paid) {
        paid = end + (goesOn ? GRACE : 0);
        renews = goesOn;
      }
    }

    if (state && paid <= now) {
      const late = await polar(
        "GET",
        `/v1/subscriptions/?external_customer_id=${encodeURIComponent(accountId)}&status=past_due&limit=100`,
      );
      for (const s of ((late?.items as Array<Record<string, unknown>>) || [])) {
        if (!validProducts.includes(String(s.product_id || ""))) continue;
        due = true;
        renews = true;
        paid = Math.max(paid, (Date.parse(String(s.past_due_at || "")) || 0) + GRACE);
      }
    }

    await env.DB.prepare(
      "UPDATE plans SET paid = ?1, renews = ?2, due = ?3, asked = ?4 WHERE account_id = ?5",
    )
      .bind(paid, renews ? 1 : 0, due ? 1 : 0, now, accountId)
      .run();
    return { ...p, paid, renews: renews ? 1 : 0, due: due ? 1 : 0, asked: now };
  }

  async function current(account: AccountRow, fresh = false): Promise<PlanRow> {
    let p = await record(account);
    const now = Date.now();
    const ranOut = now > p.paid - (p.renews ? GRACE : 0);
    if (p.customer && now - p.asked > (!ranOut ? DAY : fresh ? 5000 : ASK_AGAIN)) {
      try {
        p = (await ask(account.id)) ?? p;
      } catch (e) {
        if (!(e instanceof Error) || !("status" in e)) throw e;
      }
    }
    return p;
  }

  const isFree = (account: AccountRow) => !on || guests.has(String(account.email || "").toLowerCase());
  const look = (p: PlanRow, now = Date.now()): "paid" | "trial" | "ended" =>
    p.paid > now ? "paid" : p.trial > now ? "trial" : "ended";

  return {
    on,
    trialDays,

    async plan(account: AccountRow, fresh: boolean): Promise<PlanState> {
      if (isFree(account)) return { state: "free" };
      const p = await current(account, fresh);
      const state = look(p);
      return {
        state,
        until: state === "paid" ? p.paid - (p.renews && !p.due ? GRACE : 0) : p.trial,
        renews: state === "paid" && Boolean(p.renews),
        due: Boolean(p.due),
        customer: Boolean(p.customer),
        prices: PRICES,
      };
    },

    async mayWrite(accountId: string): Promise<boolean> {
      if (!on) return true;
      const now = Date.now();
      const cached = knownAllowed.get(accountId);
      if (cached && cached > now) return true;
      const account = await env.DB.prepare("SELECT id, identity, email, created_at FROM accounts WHERE id = ?1")
        .bind(accountId)
        .first<AccountRow>();
      if (!account) return true;
      let until = now + KNOWN;
      if (!isFree(account)) {
        const p = await current(account);
        if (look(p, now) === "ended") return false;
        until = Math.min(until, Math.max(p.paid, p.trial));
      }
      if (knownAllowed.size >= 1e4) knownAllowed.clear();
      knownAllowed.set(accountId, until);
      return true;
    },

    async checkout(account: AccountRow, every: unknown): Promise<{ url: string }> {
      if (!on) throw fail(501, "this server doesn’t charge for sync");
      if (every !== "year" && every !== "month") throw fail(400, "by the year or by the month");
      await countD1(env.DB, `checkout ${account.id}`, 20, 60 * MIN);
      if (isFree(account)) throw fail(403, "sync is free for this account");
      await record(account);
      const now = await ask(account.id);
      if (now && now.due) {
        throw fail(403, "your last payment didn’t go through. You can update your card under Manage");
      }
      if (now && now.paid > Date.now()) {
        throw fail(
          403,
          now.renews
            ? "you’re already subscribed"
            : "your subscription is still running. You can renew it under Manage",
        );
      }
      const made = await polar("POST", "/v1/checkouts/", {
        products: [products[every]],
        external_customer_id: account.id,
        customer_email: account.email || undefined,
        allow_trial: false,
        success_url: `${publicURL}/api/billing/done`,
        return_url: appURL,
      });
      if (!made || !/^https?:\/\//.test(String(made.url || ""))) {
        throw fail(502, "the payment service didn’t answer properly, try again shortly");
      }
      await env.DB.prepare("UPDATE plans SET customer = 1 WHERE account_id = ?1").bind(account.id).run();
      return { url: String(made.url) };
    },

    async manage(account: AccountRow): Promise<{ url: string }> {
      if (!on) throw fail(501, "this server doesn’t charge for sync");
      await countD1(env.DB, `manage ${account.id}`, 20, 60 * MIN);
      const made = await polar("POST", "/v1/customer-sessions/", {
        external_customer_id: account.id,
        return_url: appURL,
      });
      if (!made || !/^https?:\/\//.test(String(made.customer_portal_url || ""))) {
        throw fail(404, "there’s no subscription yet");
      }
      return { url: String(made.customer_portal_url) };
    },

    async hook(body: Record<string, unknown>): Promise<void> {
      const d = (body.data && typeof body.data === "object" ? body.data : {}) as Record<string, unknown>;
      const customer = (d.customer && typeof d.customer === "object" ? d.customer : {}) as Record<string, unknown>;
      const id = d.external_id || customer.external_id;
      if (!on || typeof id !== "string" || !/^[\w-]{10,40}$/.test(id)) return;
      const existing = await env.DB.prepare("SELECT account_id FROM plans WHERE account_id = ?1").bind(id).first();
      if (!existing) return;
      await countD1(env.DB, `hook ${id}`, 60, 10 * MIN);
      await ask(id);
    },

    async leave(account: AccountRow): Promise<void> {
      if (!on) return;
      const p = await env.DB.prepare("SELECT customer FROM plans WHERE account_id = ?1")
        .bind(account.id)
        .first<{ customer: number }>();
      if (!p) return;
      if (p.customer) await polar("DELETE", `/v1/customers/external/${encodeURIComponent(account.id)}`);
      await env.DB.prepare("DELETE FROM plans WHERE account_id = ?1").bind(account.id).run();
      knownAllowed.delete(account.id);
    },
  };
}
