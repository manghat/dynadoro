// Who rings, and when: at a block's end, once, in the tab that leads, on the device you're using, and never late.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCore, type Cue } from "@dynadoro/core";
import { createClock } from "../clock";
import type { Sound } from "../sound";

const doc = Object.assign(new EventTarget(), { hidden: false, title: "" });
beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 9) }); vi.stubGlobal("document", doc); vi.stubGlobal("navigator", {}); doc.hidden = false; });
afterEach(() => { clock?.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

let clock: ReturnType<typeof createClock> | undefined;
function setup(o: { leading?: boolean; quiet?: boolean; asks?: boolean; refresh?: (core: ReturnType<typeof createCore>) => void } = {}) {
  const heard: string[] = [], said: string[] = [], shown: string[] = [], cues: Cue[] = [];
  const core = createCore(null, { now: Date.now, cue: (c, manual) => clock!.cue(c, manual) });
  const sound = { play: (c: string) => { heard.push(c); }, tick() {} } as unknown as Sound;
  clock = createClock({ core: () => core, sound: () => sound, leading: () => o.leading ?? true, quiet: () => o.quiet ?? false, say: (t) => { said.push(t); }, notify: (t, b) => { shown.push(`${t} | ${b}`); }, passCue: (c) => { cues.push(c); }, refresh: async () => o.refresh?.(core) });
  core.dispatch({ do: "set", settings: { startNext: o.asks ? "ask" : "auto" } });
  core.dispatch({ do: "text", docId: core.state.current, text: "Write - 5\nbreak - 1\nEmail - 1" });
  clock.start(); core.dispatch({ do: "start", docId: core.state.current });
  return { core, heard, said, shown, cues };
}
/** The Mac sleeps: time passes and no timer runs. */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);

test("it warns a minute before the end of a long block, then chimes each end once", () => {
  const t = setup(); expect(t.heard).toEqual(["focus"]);
  vi.advanceTimersByTime(4 * 60e3 + 9000); expect(t.heard).toEqual(["focus", "warn"]);
  vi.advanceTimersByTime(52e3); expect(t.heard).toEqual(["focus", "warn", "break"]);
  vi.advanceTimersByTime(60e3); expect(t.heard.slice(3)).toEqual(["focus"]);
  vi.advanceTimersByTime(60e3); expect(t.heard.slice(4)).toEqual(["done"]); expect(t.shown).toEqual([]);
});
test("in the background it's a notification as well, at the end and not up to a minute later", () => {
  const t = setup(); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(5 * 60e3 + 100); expect(t.shown).toHaveLength(1); expect(t.shown[0]).toMatch(/^Break until \d+:\d\d( [AP]M)? \| Time's up on Write\. 1m to recharge\.$/);
});
test("quiet when you're on another device, and in a tab that follows", () => {
  const q = setup({ quiet: true }); vi.advanceTimersByTime(8 * 60e3); expect(q.heard).toEqual(["focus"]); expect(q.core.state.run?.phase).toBe("done"); clock!.stop();
  const f = setup({ leading: false }); vi.advanceTimersByTime(8 * 60e3); expect(f.heard).toEqual(["focus"]); expect(f.core.state.run?.index).toBe(0);
});
test("a block that ended while it slept is told with its time, not chimed", async () => {
  const t = setup(); vi.advanceTimersByTime(1000); sleep(6 * 60e3 + 30e3); await vi.advanceTimersByTimeAsync(300);
  expect(t.heard).toEqual(["focus"]); expect(t.said).toHaveLength(1); expect(t.said[0]).toMatch(/^Break ended at .+, while this was asleep\.$/); expect(t.core.state.run?.index).toBe(2);
});
test("waking up, it reads what another tab did before moving the timer on", async () => {
  const t = setup({ refresh: (core) => core.replace((s) => { s.run = null; }) }); vi.advanceTimersByTime(1000); sleep(36e5); await vi.advanceTimersByTimeAsync(300);
  expect(t.core.state.run).toBeNull(); expect(t.said).toEqual([]); expect(t.heard).toEqual(["focus"]);
});
test("the tab's title counts down, and says when it's paused", () => {
  const t = setup(); vi.advanceTimersByTime(250); expect(doc.title).toBe("05:00 · Write");
  t.core.dispatch({ do: "toggle" }); vi.advanceTimersByTime(250); expect(doc.title).toMatch(/^❙❙ .* · Write$/);
  t.core.dispatch({ do: "end" }); t.core.dispatch({ do: "end" }); vi.advanceTimersByTime(250); expect(doc.title).toBe("Dynadoro");
});

const edit = (t: ReturnType<typeof setup>, text: string) => { t.core.dispatch({ do: "text", docId: t.core.state.current, text }); };
const synced = (t: ReturnType<typeof setup>, text: string) => t.core.replace((s) => { s.docs.find((d) => d.id === s.current)!.text = text; });
const LONGER = "Write - 45\nbreak - 1\nEmail - 1", GONE = "break - 1\nEmail - 1";
test("a new number on the running line: the clock follows within two seconds, and nothing rings", () => {
  for (const change of [edit, synced]) for (const leading of [true, false]) {
    const t = setup({ leading }); vi.advanceTimersByTime(60e3); change(t, LONGER); vi.advanceTimersByTime(2000);
    expect(t.core.clock()!.text).toBe("43:58"); expect(t.heard).toEqual(["focus"]); clock!.stop();
  }
});
test("the same while it's paused", () => {
  for (const change of [edit, synced]) {
    const t = setup(); vi.advanceTimersByTime(60e3); t.core.dispatch({ do: "toggle" }); change(t, LONGER); vi.advanceTimersByTime(2000);
    expect(t.core.clock()!.text).toBe("44:00"); expect(t.core.state.run!.phase).toBe("paused"); clock!.stop();
  }
});
test("the same behind another window, where a repeating timer hardly runs", () => {
  const t = setup(); vi.advanceTimersByTime(60e3); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange"));
  const slow = vi.spyOn(t.core, "tick"); synced(t, LONGER); vi.advanceTimersByTime(1310); expect(slow).toHaveBeenCalled(); expect(t.core.clock()!.text).toBe("43:59");
});
test("taking the running line out moves the timer on: heard where it was done, and elsewhere only on the device in use", () => {
  const rings = (change: typeof edit, o: Parameters<typeof setup>[0]) => { const t = setup(o); vi.advanceTimersByTime(60e3); change(t, GONE); vi.advanceTimersByTime(2000); clock!.stop(); expect(t.core.run()!.title).toBe("Break"); return t.heard.slice(1); };
  expect(rings(edit, {})).toEqual(["break"]); expect(rings(edit, { quiet: true })).toEqual(["break"]); expect(rings(edit, { leading: false })).toEqual(["break"]);
  expect(rings(synced, {})).toEqual(["break"]); expect(rings(synced, { quiet: true })).toEqual([]); expect(rings(synced, { leading: false })).toEqual([]);
});
test("a block that waits for you says so, once, and starts when you do", () => {
  const t = setup({ asks: true }); vi.advanceTimersByTime(5 * 60e3 + 500); doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(10 * 60e3); expect(t.heard).toEqual(["focus", "warn", "break", "warn"]); expect(t.shown).toHaveLength(1); expect(t.shown[0]).toMatch(/^Ready when you are: Email/);
  t.core.dispatch({ do: "toggle" }); expect(t.heard.at(-1)).toBe("focus"); expect(t.core.clock()!.text).toBe("01:00");
});
