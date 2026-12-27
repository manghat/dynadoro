// Nothing written is ever lost: saves, tabs, crashes and moving in, on a real IndexedDB implementation.
import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, test } from "vitest";
import type { Core } from "@dynadoro/core";
import { loadOracle } from "../../../packages/core/test/oracle";
import { createKeeper, finishLeft, type Keeper } from "../src/state/keeper";
import { moveIn, OLD } from "../src/state/movein";
import { mergePacks, pack, unpack } from "../src/state/pack";
import { openStore, type Store } from "../src/state/store";
import { createCore, migrate } from "./fake-core";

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
  expect(s).toEqual({ ...was, settings: was.settings });
  expect(s.run).toMatchObject({ phase: "running", index: 1 }); expect(first.stored!.sync.state).toBe(old.get(OLD.sync));
  const again = await moveIn(store, keys(old), migrate, "b");
  expect(again).toEqual({ from: "here", stored: first.stored });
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
