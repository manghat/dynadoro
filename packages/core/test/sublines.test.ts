// Sublines (docs/PRODUCT.md "Sublines"): a quiet note that belongs to an item. The port is checked against web/app.js on
// random pages in page.test.ts; these say what the rule is.
import { expect, test } from "vitest";
import { createCore, type Command, type Doc } from "../src/index";

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const make = (text: string, kind: "plan" | "project" = "plan", o: Partial<Doc> = {}) => {
  let id = 0; const core = createCore(null, { now: () => NOW, uid: () => `id${id++}` });
  const docId = core.dispatch({ do: "newDoc", kind, name: "Test", text }).docId!, doc = () => core.doc(docId)!; Object.assign(doc(), o);
  return { core, docId, doc, go: (cmd: Command) => core.dispatch(cmd), types: () => core.lines(doc()).map((l) => l.type), shown: () => core.view(doc()).hidden.flatMap((h, i) => (h ? [] : [i])) };
};

test("one is a `//> ` right under its item, and part of it", () => {
  const { core, doc, types } = make("Copy - 20\n  //> call Sam - 20 #work\n  //> [[Launch]]\n  Hero - 5\nNext - 5");
  expect(types()).toEqual(["group", "sub", "sub", "task", "task"]);
  expect(make("Copy - 20\n  //> call Sam - 20\nNext - 5").types()).toEqual(["task", "sub", "task"]);
  const L = core.lines(doc()); expect([L[0]!.kids, L[0]!.end, L[1]!.at, L[1]!.tags]).toEqual([1, 3, 0, ["work"]]);
  expect(core.rows(doc())[1]?.parts ?? []).toEqual([]);
});
test("anywhere else it stays the comment it was", () => {
  expect(make("//> a\nCopy\n//> b\n\n  //> c\n```\n  //> d\n```\n  //> e\nCopy\n  //>f\n  // g").types()).toEqual(["comment", "note", "comment", "blank", "comment", "code", "code", "code", "comment", "note", "comment", "comment"]);
});
test("it counts for nothing", () => {
  const a = make("Copy - 20\n  //> x - 40\nNext - 5"), b = make("Copy - 20\nNext - 5");
  expect(a.core.summary(a.doc())).toEqual(b.core.summary(b.doc()));
});
test("it goes where its item goes", () => {
  const { docId, doc, go } = make("A - 5\n  //> a\nB - 5\n  //> b\n  c - 1");
  go({ do: "move", docId, line: 0, dir: 1 }); expect(doc().text).toBe("B - 5\n  //> b\n  c - 1\nA - 5\n  //> a");
  go({ do: "drop", docId, lines: [3], at: 1, depth: 1 }); expect(doc().text).toBe("B - 5\n  //> b\n  A - 5\n    //> a\n  c - 1");
});
test("checking it checks its item, and hiding done takes both", () => {
  const { docId, doc, go, core, shown } = make("A - 5\n  //> a\nB - 5");
  go({ do: "check", docId, lines: [1] }); expect(doc().text).toBe("✓ A - 5\n  //> a\nB - 5"); expect(core.lines(doc())[1]!.done).toBe(true);
  const h = make("✓ A - 5\n  //> a\nB - 5"); h.go({ do: "hideDone", on: true }); expect(h.shown()).toEqual([2]); expect(shown()).toEqual([0, 1, 2]);
});
test("a folded item keeps it on show; an open one has it under the heading", () => {
  expect(make("A\n  //> a\n  b - 1\nC", "plan", { folded: { a: true } }).shown()).toEqual([0, 1, 3]);
  expect(make("A\n  //> a\n  b - 1\nC", "plan", { zoom: "a" }).shown()).toEqual([1, 2]);
});
test("a search finds its words, never its mark, and brings it with its item", () => {
  const { core, docId, doc } = make("Copy - 5\n  //> ask Sam\nNext");
  expect(core.find("sam", docId)).toEqual([{ docId, line: 1, ranges: [[10, 13]] }]); expect(core.find("//>", docId)).toEqual([]);
  expect(core.view(doc(), { search: "copy" }).hidden).toEqual([false, false, true]); expect(core.view(doc(), { search: "sam" }).hidden).toEqual([false, false, true]);
});
test("Plan for, from a subline, is for its item", () => {
  const { core, docId, go } = make("Launch\n  Copy - 2\n    //> ask Sam", "project");
  expect(core.lists(docId, 2)).toEqual(core.lists(docId, 1)); expect(core.lists(docId, 1).length).toBeGreaterThan(0); expect(go({ do: "planFor", docId, line: 2, list: 0 }).ok).toBe(true);
});
test("in the file it's the list item's own next line", () => {
  const { core, doc } = make("A - 5\n  //> a\nB\n  //> \n  c"), md = core.toMarkdown(doc());
  expect(md.slice(md.lastIndexOf("---\n") + 4).trim()).toBe("- [ ] A - 5\n  //> a\n- B\n  //> \n  - c"); expect(core.fromMarkdown(md, "Test.md").text).toBe(doc().text);
});
