// Nothing written is ever lost: saves, tabs, crashes and moving in, on a real IndexedDB implementation.
import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, test } from "vitest";
import type { Core } from "@dynadoro/core";
import { loadOracle } from "../../../../../packages/core/test/oracle";
import { createKeeper, finishLeft, type Keeper } from "../keeper";
import { moveIn, OLD } from "../movein";
import { mergePacks, pack, unpack } from "../pack";
import { memoryStore, openStore, type Store } from "../store";
import { createTabs } from "../tabs";
import { sendIn, syncEvery } from "../../platform/sync";
import { createCore, migrate } from "@dynadoro/core";

class Notes { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); (this as Record<string, unknown>)[k] = v; } removeItem(k: string) { this.m.delete(k); delete (this as Record<string, unknown>)[k]; } }
const open: Keeper[] = [];
afterEach(() => { for (const k of open.splice(0)) k.close(); });
let n = 0;
async function tab(store: Store, notes: Notes | null = null, id = `t${n++}`) {
  const s = notes as unknown as Storage | null;
  let { stored } = await moveIn(store, null, migrate, id);
  if (stored) stored = await finishLeft(store, stored, s, id);
  const core: Core = createCore(stored && unpack(stored.pack), { now: Date.now });
  const lost = { n: 0 };
  const keeper = createKeeper({ core, store, memory: false, stored, tab: id, notes: s, saved() {}, lostLead() { lost.n++; } });
  open.push(keeper);
  const write = (text: string) => core.dispatch({ do: "text", docId: core.state.docs[0]!.id, text });
  return { core, keeper, id, write, lost, text: () => core.state.docs[0]!.text };
}
const fresh = () => openStore("t", new IDBFactory() as unknown as IDBFactory & globalThis.IDBFactory);
const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

test("typing is on disk within a moment, even without a pause", async () => {
  const store = await fresh(), a = await tab(store);
  for (let i = 0; i < 12; i++) { a.write(`typing ${i}`); await nap(30); }
  const saved = unpack((await store.read())!.pack).docs[0]!.text;
  expect(Number(saved.split(" ")[1])).toBeGreaterThan(3);
  await a.keeper.flush();
  expect((await tab(store)).text()).toBe("typing 11");
});

test("two tabs writing on the same page keep both people's lines", async () => {
  const store = await fresh(), a = await tab(store);
  a.write("one\ntwo"); await a.keeper.flush();
  const b = await tab(store);
  a.write("one\ntwo\nfrom a"); b.write("zero\none\ntwo");
  await Promise.all([a.keeper.flush(), b.keeper.flush()]);
  await a.keeper.refresh(); await b.keeper.refresh();
  expect(a.text()).toBe("zero\none\ntwo\nfrom a"); expect(b.text()).toBe(a.text());
});

test("a page deleted in one tab goes in the other, unless it was edited there", async () => {
  const store = await fresh(), a = await tab(store); a.write("x"); await a.keeper.flush();
  const b = await tab(store), [p, q] = a.core.state.docs.map((d) => d.id) as [string, string];
  a.core.dispatch({ do: "delete", docId: q }); await a.keeper.flush(); await b.keeper.refresh();
  expect(b.core.state.docs.map((d) => d.id)).toEqual([p]);
  b.write("x, edited"); a.core.dispatch({ do: "delete", docId: p });
  await a.keeper.flush(); await b.keeper.flush(); await a.keeper.refresh();
  expect(a.core.doc(p)?.text).toBe("x, edited");
});

test("killed mid-save: the next visit finishes it, even if another tab wrote since", async () => {
  const store = await fresh(), notes = new Notes(), a = await tab(store, notes);
  a.write("one\ntwo"); await a.keeper.flush();
  const b = await tab(store, notes);
  // The write never gets to the disk: only the note does.
  const dead = { ...store, write: () => new Promise<never>(() => {}) };
  const c = await tab(dead, notes, "dying");
  c.write("one\ntwo\nlast words"); c.keeper.leaving();
  expect(notes.m.size).toBe(1);
  b.write("one!\ntwo"); await b.keeper.flush();
  const d = await tab(store, notes);
  expect(d.text()).toBe("one!\ntwo\nlast words"); expect(notes.m.size).toBe(0);
  expect((await tab(store, notes)).text()).toBe(d.text());
});

test("a full disk says so, keeps what you wrote, and saves once there's room", async () => {
  const real = await fresh(); let full = true;
  const store: Store = { ...real, write: (w) => (full ? Promise.reject(new DOMException("no room", "QuotaExceededError")) : real.write(w)) };
  const a = await tab(store); a.write("kept"); await expect(a.keeper.flush()).rejects.toThrow();
  expect(a.keeper.health.get()).toBe("full"); expect(a.text()).toBe("kept");
  full = false; await a.keeper.flush();
  expect(a.keeper.health.get()).toBe("ok"); expect(unpack((await real.read())!.pack).docs[0]!.text).toBe("kept");
});

test("pages and sync state land together, and only the leader writes sync state", async () => {
  const store = await fresh(), a = await tab(store), b = await tab(store);
  await store.claim(a.id);
  a.write("agreed"); a.keeper.sync.state = "S1"; a.keeper.changed(); await a.keeper.flush();
  expect((await store.read())!.sync.state).toBe("S1");
  await store.claim(b.id); await b.keeper.refresh(true);
  a.write("agreed, more"); a.keeper.sync.state = "stale"; a.keeper.changed(); await a.keeper.flush();
  const s = (await store.read())!;
  expect(s.sync.state).toBe("S1"); expect(unpack(s.pack).docs[0]!.text).toBe("agreed, more"); expect(a.lost.n).toBe(1);
});

test("fields from a newer version come back untouched", () => {
  const s = migrate({ v: 9, current: "a", hello: { x: 1 }, docs: [{ id: "a", kind: "plan", name: "A", text: "t", later: [1] }, { id: "b", kind: "plan", name: "B", text: "u" }], settings: { theme: "dark", glow: 3 } });
  expect(unpack(pack(s, 0))).toEqual(s);
  const p = pack(s, 0), m = structuredClone(s), t = structuredClone(s);
  m.docs[0]!.text = "t\nmine"; t.docs[1]!.name = "B2"; t.settings.glow = 4;
  const out = unpack(mergePacks(p, pack(m, 0), pack(t, 0)));
  expect(out).toMatchObject({ v: 9, hello: { x: 1 }, docs: [{ text: "t\nmine", later: [1] }, { name: "B2" }], settings: { glow: 4 } });
});

// ─── From the old app ───
function oldApp(change?: (T: Record<string, any>, o: ReturnType<typeof loadOracle>) => void) {
  const o = loadOracle(), T = o.T, S = T.state();
  S.docs[0].text = "Write - 20\nbreak - 5\nEmail - 30"; S.settings.pomo = 40; S.settings.startNext = "auto";
  T.select(S.docs[0].id); T.restartPlan(S.docs[0].id);
  o.setNow(Date.UTC(2026, 11, 1, 9, 21, 0)); T.advance();
  change?.(T, o);
  const state = JSON.stringify(S); o.close();
  const session = JSON.stringify({ device: "dev", account: { server: "https://x", id: "1", token: "t", email: "e", key: "k", isNew: false }, base: { pages: {} }, version: 3, links: {}, rooms: {}, archive: {}, runAt: 5, ringer: "dev" });
  return new Map<string, string>([[OLD.state, state], [OLD.sync, session]]);
}
const keys = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null });

test("moving in brings pages, settings, a run in the middle and the session; twice changes nothing", async () => {
  const store = await fresh(), old = oldApp(), before = new Map(old);
  const first = await moveIn(store, keys(old), migrate, "a");
  expect(first.from).toBe("old");
  const s = unpack(first.stored!.pack), was = JSON.parse(old.get(OLD.state)!);
  expect(s).toEqual({ ...was, settings: { ...was.settings, startNextSet: true, planForDates: true } }); // the two things migrate() notes
  expect(s.run).toMatchObject({ phase: "running", index: 1 }); expect(first.stored!.sync.state).toBe(old.get(OLD.sync));
  const again = await moveIn(store, keys(old), migrate, "b");
  expect(again).toMatchObject({ from: "here", stored: first.stored! });
  expect(old).toEqual(before);
});

test("what's written here stays when the old app's copy is seen again, and its later edits come in", async () => {
  const store = await fresh(), old = oldApp(); await moveIn(store, keys(old), migrate, "a");
  const a = await tab(store); a.write("Write - 25\nbreak - 5\nEmail - 30"); await a.keeper.flush();
  await moveIn(store, keys(old), migrate, "b");
  expect((await tab(store)).text()).toBe("Write - 25\nbreak - 5\nEmail - 30");
  const s = JSON.parse(old.get(OLD.state)!); s.docs[0].text += "\nCall - 10"; old.set(OLD.state, JSON.stringify(s));
  await moveIn(store, keys(old), migrate, "c");
  expect((await tab(store)).text()).toBe("Write - 25\nbreak - 5\nEmail - 30\nCall - 10");
});

test("an old copy that can't be read is left alone", async () => {
  const store = await fresh();
  expect(await moveIn(store, keys(new Map([[OLD.state, "{oops"]])), migrate, "a")).toEqual({ stored: null, from: "nothing" });
});

// ─── What the lead's review found ───
const session = (token: string) => JSON.stringify({ account: { server: "https://x", id: "1", token, email: "e", key: "k" }, links: {}, base: { pages: {} }, version: 3 });

test("the page you're on was deleted in another tab: you land on one that exists", () => {
  const s = migrate(null), [a, b] = s.docs as [typeof s.docs[0], typeof s.docs[0]]; s.current = b.id;
  const base = pack(s, 0), mine = structuredClone(s), theirs = structuredClone(s);
  mine.settings.volume = 5; theirs.docs = [theirs.docs[0]!]; theirs.current = a.id;
  const out = unpack(mergePacks(base, pack(mine, 0), pack(theirs, 0)));
  expect(out.docs.map((d) => d.id)).toEqual([a.id]); expect(out.current).toBe(a.id); expect(out.settings.volume).toBe(5);
  // Each tab deleted what the other kept: one empty page, and the settings stay.
  mine.docs = [mine.docs[1]!]; const none = unpack(mergePacks(base, pack(mine, 0), pack(theirs, 0)));
  expect(none.docs).toHaveLength(1); expect(none.docs[0]!.text).toBe(""); expect(none.current).toBe(none.docs[0]!.id); expect(none.settings.volume).toBe(5);
});

test("an old session that turns up later comes over though another tab leads, and signing out here holds", async () => {
  for (const store of [await fresh(), memoryStore()]) {
    const a = await tab(store); await store.claim(a.id); a.write("written here"); await a.keeper.flush();
    const old = oldApp(); old.set(OLD.sync, session("t1"));
    const got = await moveIn(store, keys(old), migrate, "b");
    expect(got.stored!.sync.state).toBe(session("t1")); expect((await store.read())!.sync.state).toBe(session("t1"));
    expect(unpack(got.stored!.pack).docs.map((d) => d.text)).toEqual(expect.arrayContaining(["written here", "Write - 20\nbreak - 5\nEmail - 30"]));
    // The tab that led hasn't seen it: its next sync write is refused and it's told so.
    a.keeper.sync.state = "blank"; a.keeper.changed(); await a.keeper.flush();
    expect(a.lost.n).toBe(1); expect((await store.read())!.sync.state).toBe(session("t1"));
    // Signed out here; the old copy is still lying there, and stays there.
    await store.claim("c"); const s = (await store.read())!;
    await store.write({ rev: s.head.rev, tab: "c", base: s.pack, pack: s.pack, sync: { state: JSON.stringify({ account: null, links: {} }) } });
    old.set(OLD.state, old.get(OLD.state)!.replace("Email", "Mail"));
    expect((await moveIn(store, keys(old), migrate, "d")).stored!.sync.state).toBe(JSON.stringify({ account: null, links: {} }));
  }
});

test("another tab saving right after the move is no error; a copy that reads back wrong leaves nothing behind", async () => {
  const real = await fresh();
  const racing: Store = { ...real, async write(w) { const r = await real.write(w); const s = (await real.read())!; await real.write({ rev: s.head.rev, tab: "x", base: s.pack, pack: { ...s.pack, pages: { ...s.pack.pages, z: s.pack.pages[Object.keys(s.pack.pages)[0]!]! } }, sync: null }); return r; } };
  expect((await moveIn(racing, keys(oldApp()), migrate, "a")).from).toBe("old");
  // A page the caller's base doesn't know about is on disk: the check sees it, and the whole write is undone.
  const store = await fresh(), a = await tab(store); a.write("x"); await a.keeper.flush();
  const s = (await store.read())!, base = { ...s.pack, pages: {} };
  await expect(store.write({ rev: s.head.rev, tab: "m", base, pack: { ...s.pack, pages: {} }, sync: s.sync, moving: true, also: { moved: 1 } })).rejects.toThrow("read back");
  expect(await store.read()).toEqual(s); expect(await store.get("moved")).toBeUndefined();
});

/** Web Locks, enough of them: one holder, a queue, and stealing. */
function locks() {
  type Held = { no(e: unknown): void; done: boolean }; let holder: Held | null = null; const line: (() => void)[] = [];
  return { request(_n: string, o: LockOptions, fn: () => Promise<unknown>) {
    return new Promise((ok, no) => {
      const run = () => { const me: Held = (holder = { no, done: false }); const over = () => { me.done = true; if (holder === me) { holder = null; line.shift()?.(); } }; Promise.resolve().then(fn).then((v) => { over(); ok(v); }, (e) => { over(); no(e); }); };
      if (o.steal) { holder?.no(new DOMException("stolen", "AbortError")); run(); }
      else if (holder) { line.push(run); o.signal?.addEventListener("abort", () => { const i = line.indexOf(run); if (i >= 0) line.splice(i, 1); no(new DOMException("", "AbortError")); }); }
      else run();
    });
  } };
}
const win = (l: unknown) => ({ navigator: { locks: l }, document: { hidden: false, addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {} }) as unknown as Window & typeof globalThis;

for (const slow of ["claim", "onLead"] as const) test(`the lead is taken while ${slow} waits: one leader, and the disk agrees`, async () => {
  const store = await fresh(), l = locks(); await store.write({ rev: 0, tab: "x", base: null, pack: pack(migrate(null), 0), sync: null });
  let go = () => {}; const gate = new Promise<void>((ok) => { go = ok; }); let led = 0;
  const host = (wait: boolean) => ({ onLead: () => (wait && slow === "onLead" ? gate : Promise.resolve()), onLed() { led++; }, onFollow() {}, onSaved() {}, claim: async (...a: Parameters<Store["claim"]>) => { if (wait && slow === "claim") await gate; return store.claim(...a); } });
  const a = createTabs(host(true), "a", win(l)), b = createTabs(host(false), "b", win(l));
  const first = a.lead().then(() => "led", () => "lost"); await nap(10); await b.lead(); go();
  expect(await first).toBe("lost"); await nap(20);
  expect([a.leading(), b.leading(), led]).toEqual([false, true, 1]); expect((await store.read())!.head.leader).toBe("b");
  b.close(); await nap(20); // it was waiting in line
  expect(a.leading()).toBe(true); expect((await store.read())!.head.leader).toBe("a");
  a.close();
});
test("a claim that arrives late doesn't undo a newer one, unless the clock was set back", async () => {
  for (const store of [await fresh(), memoryStore()]) {
    const now = Date.now();
    expect(await store.claim("new", now)).toBe(true); expect(await store.claim("late", now - 5)).toBe(false); expect(await store.claim("new2", now, () => false)).toBe(false);
    expect(await store.claim("future", now + 9e6)).toBe(true); expect(await store.claim("after", now)).toBe(true);
  }
});

test("a tab that slept doesn't bring back a timer someone ended", async () => {
  const store = await fresh(), a = await tab(store); a.write("Write - 1\nEmail - 1");
  a.core.dispatch({ do: "start", docId: a.core.state.docs[0]!.id }); await a.keeper.flush();
  const b = await tab(store); expect(b.core.state.run?.phase).toBe("running");
  await nap(5); a.core.dispatch({ do: "end" }); a.core.dispatch({ do: "end" }); await a.keeper.flush();
  // b wakes an hour later and its clock moves on before it has heard.
  b.core.state.settings.startNext = "auto"; b.core.state.run!.segStart -= 36e5; b.core.tick(); expect(b.core.state.run?.phase).toBe("done");
  await b.keeper.flush(); await a.keeper.refresh();
  expect(b.core.state.run).toBeNull(); expect(a.core.state.run).toBeNull();
});

test("the browser cleared the disk under an open tab: its pages come back", async () => {
  const idb = new IDBFactory() as unknown as globalThis.IDBFactory, store = await openStore("t", idb), a = await tab(store);
  a.write("still here"); await a.keeper.flush(); a.core.dispatch({ do: "rename", docId: a.core.state.docs[0]!.id, name: "Mine" }); await a.keeper.flush();
  const other = await openStore("other", idb), broken: Store = { ...other };
  Object.assign(store, broken); await other.write({ rev: 0, tab: "n", base: null, pack: pack(migrate(null), 0), sync: null });
  a.core.dispatch({ do: "set", settings: { volume: 9 } }); await a.keeper.flush();
  expect(unpack((await other.read())!.pack).docs.map((d) => d.text)).toContain("still here");
});

test("how often it checks, and when an edit is sent: the shipped app's rules, first match wins", () => {
  const far = 1e7, idle = { visible: false, sinceHeard: far, sinceUsed: far, linked: false, running: false, remainingMs: 9e5, rings: true };
  const every = (o: Partial<typeof idle>) => syncEvery({ ...idle, ...o }) / 1000, seen = { visible: true };
  expect([every({ ...seen, sinceHeard: 19e3 }), every({ ...seen, sinceHeard: 21e3 }), every({ ...seen, linked: true }), every({ linked: true })]).toEqual([2, 4, 4, 120]);
  expect([every({ running: true, remainingMs: 44e3 }), every({ running: true, remainingMs: 46e3 }), every({ running: true, remainingMs: 44e3, rings: false })]).toEqual([4, 30, 30]);
  expect([every({ ...seen, sinceUsed: 299e3 }), every({ ...seen, sinceHeard: 299e3 }), every({ sinceHeard: 59e3 }), every({ sinceUsed: 1e3 })]).toEqual([10, 10, 10, 120]);
  expect([every(seen), every({}), every({ sinceHeard: 61e3 })]).toEqual([30, 120, 120]);
  const send = (together: boolean, sinceUnsent: number) => sendIn({ together, sinceUnsent });
  expect([send(false, 0), send(false, 3500), send(false, 5000), send(true, 0), send(true, 1400), send(true, 9000)]).toEqual([900, 500, 0, 300, 100, 0]);
});

test("three tabs, a slow disk, edits at any moment: every line anyone wrote is there once, in every tab", async () => {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), some = (n: number) => Math.floor(rnd() * n);
  for (let round = 0; round < 8; round++) {
    const real = await openStore("t", new IDBFactory() as unknown as IDBFactory), late = async <T,>(p: Promise<T>) => { await nap(some(12)); const v = await p; await nap(some(12)); return v; };
    const slow: Store = { ...real, read: () => late(real.read()), write: async (w) => { await nap(some(12)); return late(real.write(w)); } };
    const first = await tab(real); first.write("start"); await first.keeper.flush();
    const tabs = [await tab(slow), await tab(slow), await tab(slow)], wrote = ["start"], going: Promise<unknown>[] = [];
    for (let i = 0; i < 18; i++) {
      const t = tabs[some(3)]!, line = `${"qwertyuiopasdfghjk"[i]}${1000 + some(9000)}`, lines = t.text().split("\n");
      lines.splice(some(lines.length + 1), 0, line); t.write(lines.join("\n")); wrote.push(line);
      if (rnd() < 0.5) going.push(t.keeper.flush()); if (rnd() < 0.5) going.push(tabs[some(3)]!.keeper.refresh());
      if (rnd() < 0.6) await nap(some(15));
    }
    await Promise.all(going); for (let i = 0; i < 2; i++) for (const t of tabs) { await t.keeper.refresh(); await t.keeper.flush(); }
    for (const t of tabs) expect(t.text().split("\n").sort(), `round ${round}`).toEqual([...wrote].sort());
    for (const k of open.splice(0)) k.close();
  }
}, 60_000);
