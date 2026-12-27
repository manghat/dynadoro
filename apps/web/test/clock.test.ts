// Who rings, and when: at a block's end, once, in the tab that leads, on the device you're using, and never late.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Cue } from "@dynadoro/core";
import { createClock } from "../src/platform/clock";
import type { Sound } from "../src/platform/sound";
import { createCore } from "./fake-core";

const doc = Object.assign(new EventTarget(), { hidden: false, title: "" });
beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 9) }); vi.stubGlobal("document", doc); vi.stubGlobal("navigator", {}); doc.hidden = false; });
afterEach(() => { clock?.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

let clock: ReturnType<typeof createClock> | undefined;
function setup(o: { leading?: boolean; quiet?: boolean; refresh?: (core: ReturnType<typeof createCore>) => void } = {}) {
  const heard: string[] = [], said: string[] = [], shown: string[] = [], cues: Cue[] = [];
  const core = createCore(null, { now: Date.now, cue: (c, manual) => clock!.cue(c, manual) });
  const sound = { play: (c: string) => { heard.push(c); }, tick() {} } as unknown as Sound;
  clock = createClock({ core: () => core, sound: () => sound, leading: () => o.leading ?? true, quiet: () => o.quiet ?? false, say: (t) => { said.push(t); }, notify: (t, b) => { shown.push(`${t} | ${b}`); }, passCue: (c) => { cues.push(c); }, refresh: async () => o.refresh?.(core) });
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
  vi.advanceTimersByTime(5 * 60e3 + 100); expect(t.shown).toEqual(["Up next: break | Time's up on Write."]);
});
test("quiet when you're on another device, and in a tab that follows", () => {
  const q = setup({ quiet: true }); vi.advanceTimersByTime(8 * 60e3); expect(q.heard).toEqual(["focus"]); expect(q.core.state.run?.phase).toBe("done"); clock!.stop();
  const f = setup({ leading: false }); vi.advanceTimersByTime(8 * 60e3); expect(f.heard).toEqual(["focus"]); expect(f.core.state.run?.index).toBe(0);
});
test("a block that ended while it slept is told with its time, not chimed", async () => {
  const t = setup(); vi.advanceTimersByTime(1000); sleep(6 * 60e3 + 30e3); await vi.advanceTimersByTimeAsync(300);
  expect(t.heard).toEqual(["focus"]); expect(t.said).toHaveLength(1); expect(t.said[0]).toMatch(/^break ended at .+, while this was asleep\.$/); expect(t.core.state.run?.index).toBe(2);
});
test("waking up, it reads what another tab did before moving the timer on", async () => {
  const t = setup({ refresh: (core) => core.replace((s) => { s.run = null; }) }); vi.advanceTimersByTime(1000); sleep(36e5); await vi.advanceTimersByTimeAsync(300);
  expect(t.core.state.run).toBeNull(); expect(t.said).toEqual([]); expect(t.heard).toEqual(["focus"]);
});
test("the tab's title counts down, and says when it's paused", () => {
  const t = setup(); vi.advanceTimersByTime(250); expect(doc.title).toBe("05:00 · Write");
  t.core.dispatch({ do: "toggle" }); vi.advanceTimersByTime(250); expect(doc.title).toMatch(/^❙❙ .* · Write$/);
  t.core.dispatch({ do: "end" }); vi.advanceTimersByTime(250); expect(doc.title).toBe("Dynadoro");
});
