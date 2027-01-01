import { createCore, type Doc } from "@dynadoro/core";
import { describe, expect, it } from "vitest";
import { columns, dedent, diffText, dropDepths, stepNumber } from "./text";

const apply = (a: string, cs: ReturnType<typeof diffText>) => { let out = "", at = 0; for (const c of cs) { expect(c.from).toBeGreaterThanOrEqual(at); out += a.slice(at, c.from) + c.insert; at = c.to; } return out + a.slice(at); };
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("indentation", () => {
  it("counts a tab as two", () => expect(columns("\t  ")).toBe(4));
  it("takes columns off, never text", () => { expect(dedent("    a", 2)).toBe("  a"); expect(dedent(" a", 2)).toBe("a"); expect(dedent("\ta", 2)).toBe("a"); });
});
describe("turning a number", () => {
  it("goes in fives, and ones under five", () => { expect(stepNumber(20, "m", 1)).toBe(25); expect(stepNumber(22, "m", 1)).toBe(25); expect(stepNumber(5, "m", -1)).toBe(4); expect(stepNumber(1, "m", -1)).toBe(1); });
  it("goes in half hours and whole pomodoros", () => { expect(stepNumber(1, "h", 1)).toBe(1.5); expect(stepNumber(2, "p", 1)).toBe(3); expect(stepNumber(1, "p", -1)).toBe(1); });
});
describe("the difference between two pages", () => {
  it("touches only what changed", () => expect(diffText("a\nbcd\ne", "a\nbXd\ne")).toEqual([{ from: 3, to: 4, insert: "X" }]));
  it("adds and removes at the end of a page", () => { for (const [a, b] of [["a", "a\nb"], ["a\nb", "a"], ["", "a"], ["a", ""], ["a\n", "a"], ["a", "\na"]]) expect(apply(a, diffText(a, b))).toBe(b); });
  it("always arrives at the other page", () => {
    const r = rng(7), page = () => Array.from({ length: Math.floor(r() * 9) }, () => ["", "a", "ab", "  a", "b - 2", "✓ a"][Math.floor(r() * 6)]).join("\n");
    for (let i = 0; i < 3000; i++) { const a = page(), b = page(); expect(apply(a, diffText(a, b))).toBe(b); }
  });
});
describe("where a dragged line may land", () => {
  const core = createCore({ v: 4, docs: [], settings: {} }, { now: () => 0 }), L = (text: string) => core.lines({ id: "x", kind: "project", text, name: "", progress: {}, took: {}, folded: {}, zoom: null, created: 0, dir: "", file: null, meta: [] } as Doc);
  it("is never deeper than one under the line above", () => expect(dropDepths(L("A\n  b\nC"), [[2, 2]], 2, 1, 0).map((d) => d.depth)).toEqual([0, 1, 2]));
  it("never adopts the line below", () => expect(dropDepths(L("A\n  b\n  c\nD"), [[3, 3]], 2, 1, 0).map((d) => d.depth)).toEqual([1, 2]));
});
