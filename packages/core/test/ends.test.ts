// What a notification says when a block ends: what's next, and when that will be over if it starts by itself.
import { expect, test } from "vitest";
import { assemble, coreOf } from "../src/index";
import { loadOracle } from "./oracle";
import type { Doc } from "../src/types";

const NOON = Date.UTC(2026, 11, 1, 12, 0, 0);
function words(text: string, settings = {}, kind = "plan") {
  const o = loadOracle(null, NOON), S = JSON.parse(JSON.stringify(o.T.state())); o.close();
  S.docs = [{ id: "p", kind, name: "Today", text, progress: {}, folded: {}, zoom: null, created: 1 } as unknown as Doc]; S.current = "p"; S.run = null;
  Object.assign(S.settings, { pomo: 25, short: 5, long: 15, startNext: "auto", startNextSet: true, autoBreak: true }, settings);
  const c = assemble(S, { now: () => NOON, cue: () => {}, locale: "en-GB", timeZone: "UTC" } as never);
  coreOf(c).dispatch(kind === "plan" ? { do: "start", docId: "p" } : { do: "startStep", docId: "p", key: c.parseLines(text, kind as never)[0]!.key! });
  return c.timeline().map((e) => `${e.nTitle} | ${e.nBody}`);
}

test("blocks that start by themselves say until when", () => {
  expect(words("Write - 25\nBreak - 5\nRead - 30")).toMatchInlineSnapshot(`
    [
      "Break until 12:30 | Time's up on Write. 5m to recharge.",
      "Up next: Read, until 13:00 | Break is over. 30m.",
      "Plan complete | All 3 blocks done. Nice work.",
    ]
  `);
});
test("a focus block that may wait for you promises nothing, a break does", () => {
  expect(words("Write - 25\nBreak - 5\nRead - 30", { startNext: "ask" })).toMatchInlineSnapshot(`
    [
      "Break until 12:30 | Time's up on Write. 5m to recharge.",
      "Ready when you are: Read | Break is over. Read waits for you to start it.",
    ]
  `);
  expect(words("Write - 25\nRead - 30", { startNext: "away" })).toMatchInlineSnapshot(`
    [
      "Up next: Read | Time's up on Write. Up next: Read, 30m.",
      "Plan complete | All 2 blocks done. Nice work.",
    ]
  `);
});
test("in pomodoros, and when a branch ends", () => {
  expect(words("Write - 2p\nRead - 2p")).toMatchInlineSnapshot(`
    [
      "Break until 12:30 · Write | Pomodoro 1 of 2 done. 5m off.",
      "Back to Write, until 12:55 | Pomodoro 2 of 2.",
      "Short break until 13:00 · then Read | Time's up on Write. 5m off, then Read.",
      "Up next: Read, until 13:55 | Break is over. Pomodoro 1 of 2.",
      "Break until 13:30 · Read | Pomodoro 1 of 2 done. 5m off.",
      "Back to Read, until 13:55 | Pomodoro 2 of 2.",
      "Plan complete | All 2 blocks done. Nice work.",
    ]
  `);
  expect(words("Launch\n  Copy - 20\nRead - 30\nBreak - 10")).toMatchInlineSnapshot(`
    [
      "Time's up on Launch | Time's up on Copy. Up next: Read, 30m, until 12:50.",
      "Break until 13:00 | Time's up on Read. 10m to recharge.",
      "Plan complete | All 3 blocks done. Nice work.",
    ]
  `);
});
test("a project's own break", () => {
  expect(words("Write - 2p", {}, "project")).toMatchInlineSnapshot(`
    [
      "Pomodoro complete | Write: 1 done. Short break, 5 min, until 12:30.",
      "Break is over | Ready for the next pomodoro?",
    ]
  `);
  expect(words("Write - 2p", { autoBreak: false }, "project")).toMatchInlineSnapshot(`
    [
      "Pomodoro complete | Write: 1 done. Time for a break.",
    ]
  `);
});
