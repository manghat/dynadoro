import { cn } from "@dynadoro/ui/lib/utils";
import { createCore } from "@dynadoro/core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { placeName, placeOf } from "./places";

const press = (code: string, mods = "") => ({ code, metaKey: mods.includes("m"), ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });
let keys: typeof import("./keys");
beforeAll(async () => { vi.stubGlobal("matchMedia", () => ({ matches: false })); keys = await import("./keys"); });

describe("keys", () => {
  it("reads the same command on a Mac and elsewhere", () => {
    expect(keys.keyOf(press("Enter", "m"), true)).toBe("start");
    expect(keys.keyOf(press("Enter", "c"), false)).toBe("start");
    expect(keys.keyOf(press("Enter", "c"), true)).toBe(null);
  });
  it("tells find on this page from search, focus mode and find next", () => {
    expect([press("KeyF", "m"), press("KeyF", "ma"), press("KeyF", "ms"), press("KeyG", "ms")].map((e) => keys.keyOf(e, true))).toEqual(["find", "findAll", "focusMode", "prev"]);
  });
  it("has a second key where the browser keeps the first", () => {
    for (const [a, b, id] of [["KeyT", "KeyJ", "show"], ["KeyN", "KeyN", "newPlan"]] as const) { expect(keys.keyOf(press(a, "m"), true)).toBe(id); expect(keys.keyOf(press(b, id === "newPlan" ? "ma" : "m"), true)).toBe(id); }
  });
  it("binds no key twice", () => {
    const combos = new Map<string, string>();
    for (const code of ["Enter", "KeyP", "KeyD", "KeyT", "KeyJ", "KeyN", "KeyK", "KeyF", "KeyG", "KeyH", "KeyM", "BracketLeft", "BracketRight", "Equal", "Backslash", "Comma", "Slash"])
      for (const mods of ["m", "ma", "ms", "mas"]) { const id = keys.keyOf(press(code, mods), true); if (id) combos.set(`${code}${mods}`, id); }
    expect(new Set(combos.values()).size).toBe(24);
  });
  it("writes them the way each computer does", () => { expect(keys.pretty("mod+alt+shift+KeyN", true)).toBe("⌥⇧⌘N"); expect(keys.pretty("mod+alt+Enter", false)).toBe("Ctrl+Alt+Enter"); });
  it("goes to a page by its number", () => { expect(keys.pageNumber(press("Digit3", "c"), true)).toBe(3); expect(keys.pageNumber(press("Digit3", "a"), false)).toBe(3); expect(keys.pageNumber(press("Digit3", "cs"), true)).toBe(null); });
});

describe("places", () => {
  it("reads an address", () => {
    expect(placeOf("/p/a1", { at: "build › core" })).toEqual({ k: "page", id: "a1", at: "build › core", tag: undefined });
    expect(placeOf("/tag/work/clients", {})).toEqual({ k: "tag", tag: "work/clients" });
    expect(placeOf("/tag/caf%C3%A9", {})).toEqual({ k: "tag", tag: "café" });
    expect(placeOf("/tag/100%", {})).toEqual({ k: "tag", tag: "100%" });
    expect(placeOf("/settings", {})).toEqual({ k: "settings", section: undefined });
    expect(placeOf("/", {})).toEqual({ k: "other" });
  });
  it("names where Back goes", () => {
    const core = createCore(null, { now: () => 0 }), d = core.state.docs[1]!;
    core.dispatch({ do: "text", docId: d.id, text: "Build #essential - 6\n  Core flows - 4" });
    const key = core.lines(d)[0]!.key;
    expect(placeName(core, { k: "page", id: d.id, at: key })).toBe("Launch › Build");
    expect(placeName(core, { k: "page", id: "gone" })).toBe("");
  });
});

describe("the first page", () => {
  it("is a plan that runs as written", async () => {
    const { FIRST_PAGE } = await import("./first-page"), core = createCore(null, { now: () => 0 }), d = core.state.docs[0]!;
    core.dispatch({ do: "text", docId: d.id, text: FIRST_PAGE.text });
    expect(core.lines(d).map((l) => l.type)).toEqual(["task", "note", "task", "note", "task", "task", "note", "blank", "q", "blank"]);
    expect(core.summary(d)).toMatchObject({ canStart: true, headline: "42m · 4 blocks" });
  });
});

it("a caller's class wins over the component's own, state by state", () => {
  expect(cn("h-8 px-3 touch:h-11", "h-12 px-2")).toBe("touch:h-11 h-12 px-2");
  expect(cn("size-8.5 text-muted hover:text-ink", "size-12 text-focus-ink")).toBe("hover:text-ink size-12 text-focus-ink");
  expect(cn("leading-none text-[13px] text-ink", "text-[15px]")).toBe("text-ink text-[15px]"); // a size brings its own line height
  expect(cn("inline-flex shrink-0 gap-x-4 gap-y-2 ring-1 ring-inset ring-line", "flex-1", false, "ring-tag/20")).toBe("inline-flex gap-x-4 gap-y-2 ring-1 ring-inset flex-1 ring-tag/20");
  expect(cn("px-3", "pl-0.5")).toBe("px-3 pl-0.5"); expect(cn("pl-3", "px-1")).toBe("px-1");
  expect(cn("bg-[url(a:b)] data-[x=y:z]:bg-a", undefined, "data-[x=y:z]:bg-b")).toBe("bg-[url(a:b)] data-[x=y:z]:bg-b");
});
