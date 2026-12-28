import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { hiddenField, hiding, setHidden } from "./hidden";

function edit(lines: string[], hidden: number[], from: number, to: number, insert: string) {
  let s = EditorState.create({ doc: lines.join("\n"), extensions: hiding(() => false) });
  s = s.update({ effects: setHidden.of({ hidden: lines.map((_, i) => hidden.includes(i)), pad: 0 }) }).state;
  s = s.update({ changes: { from, to, insert } }).state;
  const out: string[] = []; for (const r of s.field(hiddenField).ranges) out.push(...s.doc.sliceString(r.from, r.to).split("\n"));
  return { text: s.doc.toString(), hidden: out };
}
it("pasting over a selection across a hidden line keeps it, still hidden, under what was pasted", () => {
  expect(edit(["    L0x", "L1x", "  L2x"], [1], 6, 13, "a\nb")).toEqual({ text: "    L0a\nb L2x\nL1x", hidden: ["L1x"] });
});
it("no edit brings a hidden line into view, or loses one", () => {
  let seed = 11, bad = 0, first = ""; const r = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  for (let i = 0; i < 20000; i++) {
    const lines = Array.from({ length: 2 + r(7) }, (_, k) => " ".repeat(r(3) * 2) + (r(6) ? `L${k}x` : "")), hidden = lines.map((_, k) => k).filter(() => r(3) === 0); if (hidden.length === lines.length) continue;
    const len = lines.join("\n").length, a = r(len + 1), b = r(2) ? a : a + r(len - a + 1), ins = ["", "z", "\n", "a\nb", "a\n"][r(5)]!;
    const got = edit(lines, hidden, a, b, ins); if (JSON.stringify(got.hidden) !== JSON.stringify(hidden.map((k) => lines[k]))) { bad++; first ||= JSON.stringify({ lines, hidden, a, b, ins, got }); }
  }
  expect(bad, first).toBe(0);
});
