// @vitest-environment node
// The app's half of push, against the real server with a pretend push service: what it asks for, when it takes it
// back, and what the service worker does with what arrives.
import { createServer, type Server } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCore, type TimelineEntry } from "@dynadoro/core";
import { Sync } from "@dynadoro/sync";
import { memoryStore, type Store } from "@/state/store";
import { createPusher, type Pusher } from "../push";
import { latePusher } from "../push-late";
import { mustShow, onPush } from "../push-sw";
import { covers, newKey, seal, unseal, upcoming, type End, type PushRecord } from "../push-words";
// @ts-ignore: plain script
import { createApp } from "../../../../../server/server.mjs";
// @ts-ignore: plain script
import { newKey as serverKey } from "../../../../../server/push.mjs";

/** A running block's end is worked out from two readings of the clock, so it can be a millisecond out. */
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(2);
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let http: Server, url = "", dir = "", app: { handler: never; push: { close(): void } }, posts: Record<string, any>[] = [], doc: EventTarget & { hidden: boolean };
const stops: (() => void)[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyna-push-")); app = await createApp({ DATA_DIR: dir, PUBLIC_URL: "https://dyna.test", PUSH_KEY: serverKey() });
  http = createServer(app.handler); await new Promise<void>((ok) => http.listen(0, ok)); url = `http://localhost:${(http.address() as AddressInfo).port}`; posts = [];
  doc = Object.assign(new EventTarget(), { hidden: false }); vi.stubGlobal("document", doc); vi.stubGlobal("addEventListener", () => {}); vi.stubGlobal("navigator", {});
});
afterEach(async () => { stops.splice(0).forEach((f) => f()); vi.unstubAllGlobals(); app.push.close(); http.closeAllConnections(); http.close(); await rm(dir, { recursive: true, force: true }); });

function registration() {
  const e = createECDH("prime256v1"); e.generateKeys(); let sub: any = null;
  const pushManager = {
    getSubscription: async () => sub,
    subscribe: async (o: { applicationServerKey: Uint8Array }) => (sub = { endpoint: `https://fcm.googleapis.com/send/${randomBytes(9).toString("hex")}`, options: { applicationServerKey: o.applicationServerKey.slice().buffer }, unsubscribe: async () => { sub = null; return true; }, toJSON: () => ({ keys: { p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }) }),
  };
  return { pushManager, sub: () => sub } as unknown as ServiceWorkerRegistration & { sub(): any };
}
const TEXT = "Write - 25\nbreak - 5\nEmail - 10";
async function device(o: { account?: string; allowed?: boolean; store?: Store; /** The code comes when this says so. */ load?: () => Promise<unknown> } = {}) {
  const store = o.store ?? memoryStore(), reg = registration(), s = { quiet: false, synced: Date.now() + 1e6, allowed: o.allowed ?? true, leading: true, audible: true, account: o.account ?? "" };
  const core = createCore(null, { now: Date.now });
  core.dispatch({ do: "set", settings: { startNext: "auto" } }); core.dispatch({ do: "text", docId: core.state.current, text: TEXT });
  const parts = {
    core, store, leading: () => s.leading, quiet: () => s.quiet, account: () => (s.account ? { server: url, key: s.account } : null), server: () => url, syncedAt: () => s.synced, allowed: () => s.allowed, tick: () => core.tick(), audible: () => s.audible, registration: async () => reg,
    fetch: (async (u: string, i: RequestInit) => { if (i.method === "POST") { posts.push({ ...JSON.parse(i.body as string), keepalive: i.keepalive }); } return fetch(u, i); }) as typeof fetch,
  };
  const p = o.load ? latePusher(parts, async () => { await o.load!(); return { createPusher }; }) : createPusher(parts);
  await p.start(); stops.push(() => p.stop());
  const act = async (cmd: Parameters<typeof core.dispatch>[0]) => { core.dispatch(cmd); p.touched(); await wait(450); };
  return { core, p, s, store, reg, act, rec: () => store.get<PushRecord>("push"), start: () => act({ do: "start", docId: core.state.current }) };
}
const stored = async () => (await readdir(join(dir, "push")).catch(() => [])).filter((f) => f.endsWith(".json")).length;
const entry = (at: number, more: Partial<TimelineEntry> = {}): TimelineEntry => ({ startAt: 0, endAt: at, title: "x", isBreak: false, cue: "focus", nTitle: "Up next: Email", nBody: "Time's up on Write.", ...more });

test("what's coming: only what's ahead, up to where a block would wait for you", () => {
  expect(upcoming([entry(100), entry(5000), entry(9000)], 1000).map((e) => e.at)).toEqual([5000, 9000]);
  const held = upcoming([entry(5000, { nTitle: "Break · Break", cue: "break" }), entry(9000, { holdAway: true }), entry(12000)], 0);
  expect(held.map((e) => e.title)).toEqual(["Break · Break", "Ready when you are: Email"]);
  expect(upcoming(Array.from({ length: 90 }, (_, i) => entry((i + 1) * 1000)), 0)).toHaveLength(40); expect(upcoming([entry(20 * 36e5)], 0)).toEqual([]);
});
test("nothing is sent again while the server's list still covers what's coming", () => {
  const e = (at: number, title = "a"): End => ({ at, title, body: "" }), ten = Array.from({ length: 10 }, (_, i) => e(1000 * (i + 1)));
  expect(covers(ten, ten.slice(1), 1500)).toBe(true); expect(covers(ten, [e(1000, "b"), ...ten.slice(1)], 0)).toBe(false); expect(covers(ten, ten.slice(0, 9), 0)).toBe(false);
  expect(covers(ten, [...ten, e(11000)], 0)).toBe(true); expect(covers(ten, [...ten, e(11000)], 4000)).toBe(false); expect(covers([], [], 0)).toBe(true);
});
test("the words are locked, and their length says little", async () => {
  const key = await newKey(), a = await seal(key, { at: 1, title: "a", body: "" }), b = await seal(key, { at: 1, title: "A much longer line than that", body: "with a body" });
  expect(a.length).toBe(b.length); expect(await unseal(key, a)).toEqual({ at: 1, title: "a", body: "" }); await expect(unseal(await newKey(), a)).rejects.toThrow();
  const long = await seal(key, { at: 1, title: "क".repeat(120), body: "日".repeat(240) }); expect(long.length).toBeLessThan(1200); expect(await unseal(key, long)).toMatchObject({ title: "क".repeat(120), body: expect.stringMatching(/^日{80,}$/) }); await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
});

test("Start sends the ends, sealed; pause takes them back; resume and +5 send new ones", async () => {
  const d = await device(); await d.start(); expect(posts).toHaveLength(1); const first = posts[0]!;
  expect(first.ends).toHaveLength(3); expect(first.keepalive).toBe(true); expect(JSON.stringify(first)).not.toMatch(/Write|Email|Break/);
  const rec = (await d.rec())!; expect((await unseal(rec.key, first.ends[0].data)).body).toMatch(/Time's up on Write/); near(first.ends[0].at, d.core.timeline()[0]!.endAt); expect(await stored()).toBe(1);
  await d.act({ do: "toggle" }); expect(posts[1]).toMatchObject({ timer: first.timer, ends: [] }); expect(await stored()).toBe(0);
  await d.act({ do: "toggle" }); await d.act({ do: "add5" }); expect(posts).toHaveLength(4); near(posts[3]!.ends[0].at - posts[2]!.ends[0].at, 300_000);
  await d.act({ do: "end" }); if (d.core.state.run) await d.act({ do: "end" }); expect(posts.at(-1)!.ends).toEqual([]); expect(await stored()).toBe(0);
  await wait(1700); const n = posts.length; d.p.check(); await wait(1700); expect(posts).toHaveLength(n); // nothing changed, nothing sent
}, 15_000);
test("closing the app right after Start still sends them", async () => {
  const d = await device(); d.core.dispatch({ do: "start", docId: d.core.state.current }); d.p.touched(); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); await wait(120); expect(posts).toHaveLength(1);
});
test("reopening the app doesn't send the same again", async () => {
  const a = await device(); await a.start(); a.p.stop(); const b = await device({ store: a.store }); b.core.replace((s) => { Object.assign(s, structuredClone(a.core.state)); }, "sync");
  // a new page gets the same subscription from the browser
  (b.reg as any).pushManager.getSubscription = async () => (a.reg as any).sub(); await wait(1900); expect(posts).toHaveLength(1);
});
test("another device takes over: it replaces the phone's rings, and the phone can't take back what isn't its own", async () => {
  const phone = await device({ account: "k1" }), laptop = await device({ account: "k1" }); await phone.start(); await laptop.start();
  expect(posts[1]!.timer).toBe(posts[0]!.timer); expect(posts[0]!.timer).not.toContain("k1"); expect(await stored()).toBe(1);
  phone.s.quiet = true; phone.p.check(); await wait(1700); expect(posts[2]).toMatchObject({ ends: [], only: expect.any(String) }); expect(await stored()).toBe(1);
  // One that can't be pushed to takes over too: the laptop's go, once.
  const desk = await device({ account: "k1", allowed: false }); await desk.start(); expect(await stored()).toBe(0); const n = posts.length; await desk.act({ do: "toggle" }); expect(posts).toHaveLength(n);
}, 15_000);
test("a phone just opened doesn't speak before it has heard from the account, unless you touch the timer", async () => {
  const d = await device({ account: "k2" }); d.s.synced = 0; d.core.dispatch({ do: "start", docId: d.core.state.current }); await wait(1800); expect(posts).toHaveLength(0);
  d.p.touched(); await wait(400); expect(posts).toHaveLength(1);
});
test("no permission, no account: nothing leaves this device, and nothing is kept", async () => {
  const d = await device({ allowed: false }); await d.start(); await d.act({ do: "toggle" }); expect(posts).toEqual([]); expect(await d.rec()).toBeUndefined();
});
test("the switch takes them back and signs the browser off", async () => {
  const d = await device(); await d.start(); await d.p.setOn(false); expect(posts.at(-1)!.ends).toEqual([]); expect(await stored()).toBe(0); expect(d.reg.sub()).toBeNull(); expect(d.p.view.get()).toEqual({ can: "yes", on: false });
  await d.p.setOn(true); expect(posts.at(-1)!.ends).toHaveLength(3);
});
test("a server without keys: it says so and asks nothing more", async () => {
  const off = await createApp({ DATA_DIR: dir, PUSH_KEY: "" }); http.removeAllListeners("request"); http.on("request", off.handler);
  const d = await device(); await d.start(); expect(posts).toEqual([]); expect(d.p.view.get().can).toBe("none");
});
test("an open page answers for the ends it knows", async () => {
  const d = await device(), p = d.p as Pusher; await d.start(); const at = d.core.timeline()[0]!.endAt; expect(p.answer(at)).toBe("rang"); expect(p.answer(at + 9000)).toBe("changed");
  doc.hidden = true; d.s.audible = false; expect(p.answer(at)).toBeNull(); d.s.quiet = true; expect(p.answer(at)).toBe("elsewhere"); d.s.leading = false; expect(p.answer(at)).toBeNull();
  d.s.leading = true; d.s.quiet = false; doc.hidden = false; expect(p.answer(Date.now() - 60_000)).toBeNull(); // before it was here to see
});

// ─── The code comes after the page ───
/** A fetch that waits to be let through, and can fail first. */
function slow(fails = 0) {
  let go = () => {}, tries = 0; const gate = new Promise<void>((ok) => { go = ok; });
  return { go: () => go(), tries: () => tries, load: async () => { if (tries++ < fails) throw new TypeError("Failed to fetch"); await gate; } };
}
test("late: a timer started before the code is here is sent when it comes", async () => {
  const c = slow(), d = await device({ load: c.load }); expect(c.tries()).toBe(0); await d.start(); expect(c.tries()).toBe(1); expect(posts).toHaveLength(0);
  c.go(); await wait(450); expect(posts).toHaveLength(1); near(posts[0]!.ends[0].at, d.core.timeline()[0]!.endAt);
  await d.act({ do: "toggle" }); expect(posts[1]!.ends).toEqual([]);
});
test("late: started, and the app hidden before the code is here: sent the moment it comes", async () => {
  const c = slow(), d = await device({ load: c.load }); d.core.dispatch({ do: "start", docId: d.core.state.current }); d.p.touched(); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange"));
  c.go(); await wait(120); expect(posts).toHaveLength(1);
});
test("late: a timer another device moved, and the app hidden before the code is here", async () => {
  const c = slow(), d = await device({ load: c.load }); d.core.dispatch({ do: "start", docId: d.core.state.current }); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); expect(c.tries()).toBe(1);
  c.go(); await wait(120); expect(posts).toHaveLength(1);
});
test("late: with an account, when the page opened is what counts, not when the code came", async () => {
  const c = slow(), d = await device({ account: "k3", load: c.load }); d.core.dispatch({ do: "start", docId: d.core.state.current }); await wait(20); d.s.synced = Date.now(); await wait(600);
  c.go(); await wait(1900); expect(posts).toHaveLength(1);
});
test("late: the service worker gets its answer once the code is here", async () => {
  const sw = new EventTarget(); vi.stubGlobal("navigator", { serviceWorker: sw }); const said: unknown[] = [];
  const ask = (at: number) => sw.dispatchEvent(Object.assign(new Event("message"), { data: { ends: at }, ports: [{ postMessage: (a: unknown) => said.push(a) }] }));
  const c = slow(), d = await device({ load: c.load }); d.core.dispatch({ do: "start", docId: d.core.state.current }); const at = d.core.timeline()[0]!.endAt;
  ask(at); await wait(50); expect(said).toEqual([]); c.go(); await wait(50); expect(said).toEqual(["rang"]);
  ask(at); ask(at + 9000); expect(said).toEqual(["rang", "rang", "changed"]);
});
test("late: it couldn't be fetched, so it's tried again, and nothing is lost", async () => {
  const c = slow(2), d = await device({ load: c.load }); c.go(); await d.start(); expect(c.tries()).toBe(1); expect(posts).toHaveLength(0);
  d.p.look(); await wait(50); expect(c.tries()).toBe(2); await d.p.setOn(true); expect(c.tries()).toBe(3); await wait(450); expect(posts).toHaveLength(1);
  vi.useFakeTimers(); try { const f = slow(1), e = await device({ load: f.load }); f.go(); await vi.advanceTimersByTimeAsync(600); expect(f.tries()).toBe(1); await vi.advanceTimersByTimeAsync(15_000); expect(f.tries()).toBe(2); e.p.stop(); } finally { vi.useRealTimers(); }
});
test("late: the switch works, and Settings knows how it stands before it's opened", async () => {
  const c = slow(), d = await device({ load: c.load }); await d.start(); c.go(); await wait(450); expect(d.p.view.get()).toEqual({ can: "yes", on: true });
  await d.p.setOn(false); expect(d.p.view.get()).toEqual({ can: "yes", on: false }); expect(posts.at(-1)!.ends).toEqual([]); expect(d.reg.sub()).toBeNull();
  const seen: unknown[] = [], e = await device({ store: d.store, load: async () => {} }); e.p.view.subscribe(() => seen.push(e.p.view.get())); await wait(900);
  expect(seen.at(-1)).toEqual({ can: "yes", on: false }); expect(seen).not.toContainEqual({ can: "yes", on: true });
});
test("late: closed before the code came: nothing starts", async () => {
  const c = slow(), d = await device({ load: c.load }); await d.start(); d.p.stop(); c.go(); await wait(450); expect(posts).toEqual([]);
});

// ─── The service worker ───
const CHROME = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0 Mobile Safari/537.36", IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
async function arrive(o: { ua?: string; answer?: string | null; frozen?: boolean; pages?: boolean; late?: number; vault?: unknown; sync?: unknown; quiet?: boolean; lost?: boolean; has?: string } = {}) {
  const store = memoryStore(), key = await newKey(), at = Date.now() - (o.late ?? 0), end: End = { at, title: "Break · Break", body: "Time's up on Write.", ...(o.quiet ? { quiet: true } : {}) };
  const rec: PushRecord = { key, id: "me", on: true, posted: { server: "https://s.test", timer: "t", gen: "g", endpoint: "e", ends: [end] } };
  if (!o.lost) await store.set("push", rec); if (o.sync) await store.set("sync", JSON.stringify(o.sync));
  const shown: { title: string; body: string; silent: boolean; renotify: boolean }[] = [], asked: string[] = [];
  const page = { url: "https://d.test/app/", postMessage: (_m: unknown, [port]: MessagePort[]) => { if (!o.frozen) port!.postMessage(o.answer ?? null); } };
  const sw = { registration: { scope: "https://d.test/app/", getNotifications: async () => (o.has ? [{ data: { id: o.has } }] : []), showNotification: async (title: string, n: any) => { shown.push({ title, body: n.body, silent: n.silent, renotify: n.renotify }); } }, clients: { matchAll: async () => (o.pages === false ? [] : [page]) } };
  await onPush(sw as never, { id: "g.0", gen: "g", data: await seal(key, end) }, { ua: o.ua ?? CHROME, store: async () => store, fetch: (async (u: string, i?: RequestInit) => { asked.push(`${i?.method ?? "GET"} ${u} ${i?.body ?? ""}`); return Response.json(o.vault ? { version: 9, data: o.vault } : { version: 1 }); }) as typeof fetch });
  return { shown, asked };
}
test("closed: it rings, with the words", async () => {
  expect((await arrive({ pages: false })).shown).toEqual([{ title: "Break · Break", body: "Time's up on Write.", silent: false, renotify: true }]);
  expect((await arrive({ pages: false, late: 4 * 60e3 })).shown[0]!.body).toMatch(/^Ended at .+\. Time's up on Write\.$/); expect((await arrive({ pages: false, quiet: true })).shown[0]!.silent).toBe(true);
  expect((await arrive({ pages: false, lost: true })).shown[0]!.title).toBe("Time’s up"); expect((await arrive({ pages: false, has: "g.0" })).shown).toEqual([]);
});
test("open and heard: one ring. A frozen page, or one that made no sound, doesn't count", async () => {
  expect((await arrive({ answer: "rang" })).shown).toEqual([]); expect((await arrive({ answer: "changed" })).shown).toEqual([]);
  expect((await arrive({ answer: null })).shown).toHaveLength(1); expect((await arrive({ frozen: true })).shown[0]!.silent).toBe(false);
});
test("on iPhone every push shows something, without a sound if the app has rung", async () => {
  expect([IPHONE, CHROME].map(mustShow)).toEqual([true, false]);
  expect((await arrive({ ua: IPHONE, answer: "rang" })).shown).toMatchObject([{ title: "Break · Break", silent: true }]); expect((await arrive({ ua: IPHONE, answer: "changed" })).shown).toMatchObject([{ body: "Your timer has changed since.", silent: true }]);
});
test("a Mac that took over while the phone was closed: the phone stays quiet, and the rest is taken back", async () => {
  const key = randomBytes(32).toString("base64url"), sync = { device: "phone", ringer: "phone", version: 4, base: { run: { v: { phase: "running" }, by: "phone" } }, account: { server: "https://s.test", token: "tok", key } };
  const vault = (run: unknown) => Sync.seal(key, { pages: {}, run });
  const took = await arrive({ pages: false, sync, vault: await vault({ v: { phase: "paused" }, by: "mac" }) }); expect(took.shown).toEqual([]); expect(took.asked[1]).toBe('POST https://s.test/api/push {"timer":"t","ends":[],"only":"g"}');
  expect((await arrive({ pages: false, sync, vault: await vault({ v: { phase: "running" }, by: "phone" }) })).shown).toHaveLength(1); // only words changed
  expect((await arrive({ pages: false, sync })).shown).toHaveLength(1);
});
