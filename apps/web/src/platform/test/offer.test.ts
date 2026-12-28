// One quiet offer at a time, and one whose moment hasn't come never hides another.
import { expect, test } from "vitest";
import { pickOffer, type Moment } from "../offer";

const all: Moment = { run: null, update: true, asked: {}, canNotify: true, canInstall: true, canSync: true, wrote: true };
const pick = (m: Partial<Moment>) => pickOffer({ ...all, ...m });

test("install waits for a timer, and sync shows meanwhile", () => {
  expect(pick({ update: false, canNotify: false })).toBe("sync");
  expect(pick({ update: false, canNotify: false, run: "running" })).toBe("install");
});
test("an update waits for the timer to go, and notify shows meanwhile", () => {
  expect(pick({ run: "running" })).toBe("notify"); expect(pick({})).toBe("update");
});
test("a run starts, pauses, goes on and ends", () => {
  expect((["running", "waiting", "running", null] as const).map((run) => pick({ run }))).toEqual(["notify", null, "notify", "update"]);
});
test("one said no to lets the next through", () => {
  expect(pick({ run: "running", asked: { notify: 1 } })).toBe("install"); expect(pick({ run: "running", asked: { notify: 1, install: 1 } })).toBeNull();
  expect(pick({ update: false })).toBe("sync"); expect(pick({ update: false, asked: { sync: 1 } })).toBeNull();
});
test("sync waits until something was written", () => { expect(pick({ update: false, wrote: false })).toBeNull(); });
