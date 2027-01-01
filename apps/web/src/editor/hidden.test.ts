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
it("a new line on a zoomed branch's last line stays in the branch, folded or not", () => {
  const enter = (lines: string[], hidden: number[], on: number, last: number) => {
    let s = EditorState.create({ doc: lines.join("\n"), extensions: hiding(() => false) }); const at = s.doc.line(on + 1).to;
    s = s.update({ effects: setHidden.of({ hidden: lines.map((_, i) => hidden.includes(i)), pad: 2, last }) }).state;
    s = s.update({ changes: { from: at, insert: "\n  " }, selection: { anchor: at + 3 } }).state; expect(s.field(hiddenField).ranges.some((r) => s.selection.main.head >= r.from && s.selection.main.head <= r.to)).toBe(false); return `${s.sliceDoc(0, s.selection.main.head)}|${s.sliceDoc(s.selection.main.head)}`;
  };
  expect(enter(["A", "  a", "B", "C"], [0, 2, 3], 1, 1)).toBe("A\n  a\n  |\nB\nC");
  expect(enter(["A", "  a", "    b", "B", "C"], [0, 2, 3, 4], 1, 2)).toBe("A\n  a\n    b\n  |\nB\nC");
  expect(enter(["A", "  a", "    b", "  c", "B"], [0, 2, 4], 1, 3)).toBe("A\n  a\n    b\n  |\n  c\nB");
});
