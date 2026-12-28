// A phone that rings when the app is closed. While a timer runs, the server holds the next block ends and pushes each
// at its time. Whatever changes them (pausing, +5, finishing, another device taking over) replaces them.
import type { Core } from "@dynadoro/core";
import { live, type Live } from "@/state/live";
import type { Store } from "@/state/store";
import { accountTimer, b64, covers, newKey, seal, unb64, upcoming, type Answer, type End, type PushRecord } from "./push-words";

export interface PushView {
  /** "never": this browser can't. "none": this server doesn't. "unknown": not asked yet, or offline. "failed": the browser wouldn't sign up. */
  can: "yes" | "never" | "none" | "unknown" | "failed";
  /** The switch in Settings. */ on: boolean;
}
export interface Pusher {
  readonly view: Live<PushView>;
  /** A person moved the timer here: this device rings now. */
  touched(): void;
  /** Something that decides who rings may have changed (sync, the lead, permission). */
  check(): void;
  setOn(on: boolean): Promise<void>;
  /** Ask the server whether it sends pushes, for Settings. */
  look(): void;
  /** What the service worker asks when a push arrives while this page is open. */
  answer(at: number): Answer;
  start(): Promise<void>; stop(): void;
}
export interface PusherParts {
  core: Core; store: Store;
  leading(): boolean; /** Another of your devices rings. */ quiet(): boolean;
  account(): { server: string; key: string } | null; server(): string;
  /** When the account was last in step, 0 if it hasn't been. */ syncedAt(): number;
  /** Notifications are allowed here. */ allowed(): boolean;
  /** Move the timer on if it's time (clock.ts), so an answer is about now. */ tick(): void;
  /** Would a chime be heard? */ audible(): boolean;
  /** When the page was opened or last came back, if that was before this code arrived. */ opened?: number;
  /** null where there's no service worker (the dev server). */ registration?(): Promise<ServiceWorkerRegistration | null>;
  fetch?: typeof fetch;
}
class Said extends Error { constructor(readonly status: number) { super(`server said ${status}`); } }
const NOW = 200, SOON = 1500; // a person's own change goes at once; the rest once it has settled

export function createPusher(o: PusherParts): Pusher {
  const { core, store } = o, ask = o.fetch ?? ((u, i) => fetch(u, i));
  const registration = o.registration ?? (async () => { const r = await navigator.serviceWorker?.getRegistration(); return r?.active ? r : null; });
  const able = typeof PushManager !== "undefined" || !!o.registration;
  const view = live<PushView>({ can: able ? "unknown" : "never", on: true });
  const set = (v: Partial<PushView>) => { const n = { ...view.get(), ...v }; if (n.can !== view.get().can || n.on !== view.get().on) view.set(n); };
  let mine = false, told = false, since = o.opened ?? Date.now(), timer: ReturnType<typeof setTimeout> | undefined, due = 0, busy = false, again = false, stopped = false;
  const keys = new Map<string, string | null>(), made = Date.now();

  // ─── What's kept ───
  const kept = async () => (await store.get<PushRecord>("push")) ?? null;
  /** Made when it's first needed, so someone who never rings from here has none. */
  async function record(): Promise<PushRecord> {
    const r = await kept(); if (r) return r;
    const fresh: PushRecord = { key: await newKey(), id: b64(crypto.getRandomValues(new Uint8Array(24))), on: true, posted: null };
    await store.set("push", fresh); return fresh;
  }
  // ─── The server ───
  async function serverKey(server: string): Promise<string | null> {
    if (!keys.has(server)) {
      const r = await ask(`${server}/api/push`, { cache: "no-store" });
      if (r.status >= 500 && r.status !== 501) throw new Said(r.status);
      const j = r.ok ? ((await r.json().catch(() => null)) as { key?: unknown } | null) : null; // an older server has no such address
      keys.set(server, typeof j?.key === "string" ? j.key : null);
    }
    const key = keys.get(server)!; if (able && view.get().can !== "failed") set({ can: key ? "yes" : "none" });
    return key;
  }
  async function post(server: string, body: Record<string, unknown>): Promise<{ gen?: string }> {
    // keepalive: it still arrives if the app is closed the moment after Start.
    const r = await ask(`${server}/api/push`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true, cache: "no-store" });
    if (!r.ok) throw new Said(r.status);
    return (await r.json()) as { gen?: string };
  }
  async function subscribe(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription | null> {
    try {
      let sub = await reg.pushManager.getSubscription();
      const was = sub?.options.applicationServerKey;
      if (sub && was && b64(new Uint8Array(was)) !== key) { await sub.unsubscribe(); sub = null; } // another server's, or its key changed
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(key) });
      set({ can: "yes" }); return sub;
    } catch { set({ can: "failed" }); return null; }
  }

  // ─── What should ring here ───
  // Also remembers ends that have just passed, to answer for them.
  let expected: number[] = [];
  function next(): End[] {
    const s = core.state.settings, now = Date.now(), ends = upcoming(core.timeline(), now, s.sound === "off" || !s.volume);
    expected = [...expected.filter((at) => at <= now + 500 && at > now - 120_000), ...ends.map((e) => e.at)];
    return ends;
  }
  async function once(): Promise<void> {
    const ends = next(); if (!o.leading()) return;
    const acc = o.account(), server = acc?.server ?? o.server(), quiet = o.quiet();
    const had = await kept(), account = acc ? await accountTimer(acc.key) : null; let posted = had?.posted ?? null;
    const keep = async (p: PushRecord["posted"]) => { posted = p; await store.set("push", { ...(await record()), posted: p }); };
    // Someone else rings now, or this device goes by another name: take back what this one asked for, and only that.
    if (posted && (quiet || posted.timer !== (account ?? had!.id) || posted.server !== server)) {
      if (posted.ends.some((e) => e.at > Date.now())) await post(posted.server, { timer: posted.timer, ends: [], only: posted.gen });
      await keep(null);
    }
    if (quiet) { mine = told = false; return; }
    // Just opened, this device may not have heard yet that another took over. Only what a person does here can't wait.
    if (acc && !mine && o.syncedAt() < since) return;
    const reg = had?.on !== false && able && o.allowed() && ends.length ? await registration() : null;
    const key = reg || (acc && mine && !told) ? await serverKey(server) : null, sub = reg && key ? await subscribe(reg, key) : null;
    if (!sub) {
      // Paused, ended, or nothing to ring with here. Another device may still have rings coming for this same timer.
      if (posted ? posted.ends.some((e) => e.at > Date.now()) : acc && mine && !told && key) { await post(server, { timer: account ?? had!.id, ends: [] }); told = true; }
      if (posted) await keep(null);
      mine = false; return;
    }
    if (posted && posted.endpoint === sub.endpoint && covers(posted.ends, ends, Date.now())) { mine = false; return; }
    const rec = await record(), id = account ?? rec.id, j = sub.toJSON(), sealed = await Promise.all(ends.map(async (e) => ({ at: e.at, data: await seal(rec.key, e) })));
    const { gen } = await post(server, { timer: id, now: Date.now(), sub: { endpoint: sub.endpoint, keys: j.keys }, ends: sealed });
    mine = told = false; await keep({ server, timer: id, gen: gen ?? "", endpoint: sub.endpoint, ends });
  }
  async function run() {
    clearTimeout(timer); timer = undefined; if (stopped) return;
    if (busy) { again = true; return; }
    busy = true; let retry = 0;
    try { do { again = false; await once(); } while (again); }
    catch (e) {
      const status = e instanceof Said ? e.status : 0;
      if (status === 501) keys.delete(o.account()?.server ?? o.server());
      else if (!status || status === 429 || status >= 500) retry = status === 429 ? 60_000 : 15_000;
    } finally { busy = false; }
    if (retry) soon(retry); else if (again) void run();
  }
  /** The earliest ask wins. */
  function soon(ms: number) {
    const at = Date.now() + ms; if (stopped || (timer !== undefined && due <= at)) return;
    clearTimeout(timer); due = at; timer = setTimeout(() => void run(), ms);
  }

  const off = new AbortController(); let unsubscribe = () => {};
  return {
    view,
    touched() { mine = true; if (document.hidden) void run(); else soon(NOW); },
    check: () => soon(SOON),
    async setOn(on) {
      await store.set("push", { ...(await record()), on }); set({ on }); await run();
      if (!on) await (await (await registration())?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
    },
    look() { void serverKey(o.account()?.server ?? o.server()).catch(() => {}); },
    answer(at) {
      if (!o.leading()) return null;
      next(); o.tick();
      if (o.quiet()) return "elsewhere";
      // One from before this code was here to see it: it can't tell.
      if (!expected.some((x) => Math.abs(x - at) < 1500)) return at <= made ? null : "changed";
      const s = core.state.settings;
      return !document.hidden || o.audible() || s.sound === "off" || !s.volume ? "rang" : null;
    },
    async start() {
      set({ on: (await store.get<PushRecord>("push").catch(() => undefined))?.on !== false });
      unsubscribe = core.subscribe(() => soon(SOON));
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) { if (timer !== undefined) void run(); } // the last chance before the app is closed
        else { since = Date.now(); soon(SOON); }
      }, { signal: off.signal });
      addEventListener("online", () => soon(NOW), { signal: off.signal });
      // Hidden already: this came late, and the app may be about to close.
      if (document.hidden) void run(); else soon(SOON);
    },
    stop() { stopped = true; clearTimeout(timer); off.abort(); unsubscribe(); },
  };
}
