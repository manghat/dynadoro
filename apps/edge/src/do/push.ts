// PushDO: 1 Durable Object per active timer subscription, replacing Vercel Queues with native DO Alarms.
// Sends RFC 8291 / RFC 8292 encrypted Web Push when each block end is due.
import { DurableObject } from "cloudflare:workers";
import { type CleanSubscription, createVapidSigner, encryptWebPush, type VapidSigner } from "../push-crypto";
import { type Env, MIN } from "../types";

const STALE = 5 * MIN;
const HOLD = 10 * 60;
const RETRY_MS = 10e3;
const MAX_TRIES = 5;

export interface PushEnd {
  at: number;
  data: string;
}

interface PlanRecord {
  gen: string;
  sub: CleanSubscription;
  ends: PushEnd[];
  idx: number;
  retries: number;
}

export class PushDO extends DurableObject<Env> {
  private signerPromise: Promise<VapidSigner | null> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS push_plan (
        id        INTEGER PRIMARY KEY CHECK (id = 1),
        gen       TEXT NOT NULL,
        sub_json  TEXT NOT NULL,
        ends_json TEXT NOT NULL,
        idx       INTEGER NOT NULL,
        retries   INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  private getSigner(): Promise<VapidSigner | null> {
    if (!this.signerPromise) {
      const key = this.env.PUSH_KEY;
      const contact = this.env.PUSH_CONTACT || this.env.PUBLIC_URL || "https://www.dynadoro.app";
      this.signerPromise = key ? createVapidSigner(key, contact) : Promise.resolve(null);
    }
    return this.signerPromise;
  }

  private readPlan(): PlanRecord | null {
    const rows = this.ctx.storage.sql
      .exec("SELECT gen, sub_json, ends_json, idx, retries FROM push_plan WHERE id = 1")
      .toArray();
    if (!rows.length) return null;
    const r = rows[0]!;
    return {
      gen: String(r.gen),
      sub: JSON.parse(String(r.sub_json)) as CleanSubscription,
      ends: JSON.parse(String(r.ends_json)) as PushEnd[],
      idx: Number(r.idx),
      retries: Number(r.retries),
    };
  }

  private async dropPlan(): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM push_plan");
    await this.ctx.storage.deleteAlarm();
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const sql = this.ctx.storage.sql;

    if (url.pathname === "/plan" && req.method === "POST") {
      const body = (await req.json()) as { gen: string; sub: CleanSubscription; ends: PushEnd[] };
      sql.exec(
        `INSERT INTO push_plan (id, gen, sub_json, ends_json, idx, retries) VALUES (1, ?, ?, ?, 0, 0)
         ON CONFLICT(id) DO UPDATE SET gen = excluded.gen, sub_json = excluded.sub_json, ends_json = excluded.ends_json, idx = 0, retries = 0`,
        body.gen,
        JSON.stringify(body.sub),
        JSON.stringify(body.ends),
      );
      await this.ctx.storage.setAlarm(Math.max(Date.now(), body.ends[0]!.at));
      return Response.json({ gen: body.gen });
    }

    if (url.pathname === "/clear" && req.method === "POST") {
      const body = (await req.json()) as { only?: string };
      if (body.only !== undefined) {
        const cur = this.readPlan();
        if (!cur || cur.gen !== body.only) return Response.json({});
      }
      await this.dropPlan();
      return Response.json({});
    }

    return Response.json({ error: "not found" }, { status: 404 });
  }

  private async deliver(sub: CleanSubscription, text: string): Promise<"sent" | "gone" | "refused" | "later"> {
    const signer = await this.getSigner();
    if (!signer) return "refused";
    let status = 0;
    try {
      const encrypted = await encryptWebPush(sub, text);
      const authHeader = await signer.header(new URL(sub.endpoint).origin);
      const res = await fetch(sub.endpoint, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(10e3),
        body: encrypted as BodyInit,
        headers: {
          authorization: authHeader,
          ttl: String(HOLD),
          urgency: "high",
          topic: "dynadoro-run",
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
        },
      });
      status = res.status;
      await res.body?.cancel();
    } catch {
      return "later";
    }
    if (status >= 200 && status < 300) return "sent";
    if (status === 404 || status === 410) return "gone";
    if (status === 429 || status >= 500) return "later";
    console.error(`push: ${new URL(sub.endpoint).hostname} said ${status}`);
    return "refused";
  }

  override async alarm(): Promise<void> {
    const plan = this.readPlan();
    if (!plan) return;
    const now = Date.now();
    let idx = plan.idx;
    while (idx < plan.ends.length && now - plan.ends[idx]!.at > STALE) idx++;
    if (idx >= plan.ends.length) {
      await this.dropPlan();
      return;
    }

    const end = plan.ends[idx]!;
    const payload = JSON.stringify({ id: `${plan.gen}.${idx}`, gen: plan.gen, data: end.data });
    const got = await this.deliver(plan.sub, payload);

    // Re-read in case a new plan replaced this one while awaiting fetch
    const latest = this.readPlan();
    if (!latest || latest.gen !== plan.gen) return;

    if (got === "gone") {
      await this.dropPlan();
      return;
    }

    let next = idx + 1;
    while (next < latest.ends.length && Date.now() - latest.ends[next]!.at > STALE) next++;
    const hasMore = next < latest.ends.length;
    const nextAt = hasMore ? latest.ends[next]!.at : Infinity;

    if (got === "later" && latest.retries < MAX_TRIES && Date.now() + RETRY_MS < nextAt) {
      this.ctx.storage.sql.exec("UPDATE push_plan SET idx = ?, retries = ? WHERE id = 1", idx, latest.retries + 1);
      await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
      return;
    }

    if (hasMore) {
      this.ctx.storage.sql.exec("UPDATE push_plan SET idx = ?, retries = 0 WHERE id = 1", next);
      await this.ctx.storage.setAlarm(Math.max(Date.now(), nextAt));
    } else {
      await this.dropPlan();
    }
  }
}
