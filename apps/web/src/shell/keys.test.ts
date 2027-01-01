import { expect, test, vi } from "vitest";
vi.stubGlobal("matchMedia", () => ({ matches: false }));
const { findKeys } = await import("./key-list");
const mac: Parameters<typeof findKeys>[0] = [["Timer", [["⌘P", "Pause or resume"], ["⌥⌘P", "End the timer"], ["⌘D", "Done"]]], ["View", [["⇧⌘F", "Focus mode"]]]];
const what = (list: typeof mac, q: string) => findKeys(list, q).flatMap(([, rows]) => rows.map((r) => r[1]));
test("the shortcuts list is searched by what a key does, as it's drawn, or as it's said", () => {
  expect(what(mac, "")).toHaveLength(4); expect(what(mac, "pause")).toEqual(["Pause or resume"]); expect(what(mac, "timer done")).toEqual(["Done"]);
  for (const q of ["cmd p", "cmd+p"]) expect(what(mac, q), q).toEqual(["Pause or resume", "End the timer"]);
  expect(what(mac, "⇧⌘f")).toEqual(["Focus mode"]); expect(what(mac, "shift")).toEqual(["Focus mode"]); expect(what(mac, "zzz")).toEqual([]);
  const pc: typeof mac = [["Timer", [["Ctrl+P", "Pause or resume"], ["Ctrl+Alt+P", "End the timer"], ["Ctrl+Shift+F", "Focus mode"]]]];
  expect(what(pc, "ctrl p")).toEqual(["Pause or resume", "End the timer"]); expect(what(pc, "ctrl+shift+f")).toEqual(["Focus mode"]);
});
