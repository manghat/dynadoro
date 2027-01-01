import { beforeEach, expect, test, vi } from "vitest";
import { createCore } from "@dynadoro/core";

let touch = false; const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
vi.stubGlobal("matchMedia", () => ({ matches: touch }));
beforeEach(() => { kept.clear(); touch = false; vi.useFakeTimers(); });
/** As if the page had just been loaded. */
const load = async () => { vi.resetModules(); return import("../tried"); };
const core = () => createCore(null, { now: Date.now });

test("nothing saved about it: there's no list, and nothing anyone does makes one", async () => {
  const { tried, watchTried } = await load(), c = core(); watchTried(c); c.dispatch({ do: "start", docId: c.state.current }); tried.tick("turn"); tried.putAway(); tried.bring();
  expect(tried.get()).toBeNull(); expect(kept.size).toBe(0);
});
test("what's done here ticks, what sync brings doesn't", async () => {
  const { tried, watchTried } = await load(); tried.begin(); const c = core(), id = c.state.current; watchTried(c);
  const text = (t: string) => c.dispatch({ do: "text", docId: id, text: t });
  c.replace((s) => { s.docs[0]!.text += "\nTheirs - 5"; s.wins = { ...s.wins, n: 3 }; }, "sync"); vi.advanceTimersByTime(2000); expect(tried.get()!.did).toEqual([]);
  text(c.doc(id)!.text.replace(" - 5", " - 15")); vi.advanceTimersByTime(2000); expect(tried.get()!.did).toEqual([]);
  text(`${c.doc(id)!.text}\nMine - 1`); vi.advanceTimersByTime(600); text(`${c.doc(id)!.text}0`); vi.advanceTimersByTime(700); expect(tried.get()!.did).toEqual([]);
  vi.advanceTimersByTime(600); expect(tried.get()!.did).toEqual(["write"]);
  c.dispatch({ do: "start", docId: id }); expect(tried.get()!.did).toEqual(["write", "start"]);
  vi.advanceTimersByTime(60_000); c.dispatch({ do: "done" }); expect(tried.get()!.did).toEqual(["write", "start", "done"]);
});
test("a sample written over ticks, and so does a page cleared for your own", async () => {
  for (const f of [(t: string) => t.replace(/^.* - /, "Email Priya - "), () => "Email Priya - 15"]) {
    kept.clear(); const { tried, watchTried } = await load(); tried.begin(); const c = core(), id = c.state.current, off = watchTried(c);
    c.dispatch({ do: "text", docId: id, text: f(c.doc(id)!.text) }); vi.advanceTimersByTime(1300); expect(tried.get()!.did).toEqual(["write"]); off();
  }
});
test("on a phone checking a line off ticks only as the swipe", async () => {
  touch = true; const { tried, watchTried } = await load(); tried.begin(); const c = core(); watchTried(c);
  c.dispatch({ do: "start", docId: c.state.current }); vi.advanceTimersByTime(60_000); c.dispatch({ do: "done" }); expect(tried.get()!.did).toEqual(["start"]);
});
test("finished, it's gone the next time; put away, it comes back with its ticks", async () => {
  let m = await load(); m.tried.begin(); m.tried.tick("start"); m.tried.putAway(); m = await load(); expect(m.tried.get()).toEqual({ did: ["start"], away: true });
  m.tried.bring(); expect(m.tried.get()).toEqual({ did: ["start"], away: false });
  for (const k of ["write", "done", "turn"] as const) m.tried.tick(k); expect(m.tried.get()!.away).toBe(false);
  m = await load(); expect(m.tried.get()!.away).toBe(true); m.tried.bring(); expect(m.tried.get()).toEqual({ did: [], away: false });
});
