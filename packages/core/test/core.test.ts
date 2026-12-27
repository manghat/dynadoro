// The way in: createCore, migrate, commands and what comes back untouched.
import { expect, test } from "vitest";
import { createCore, isSample, migrate, type AppState, type Command } from "../src/index";
import { pageText, rng } from "./gen";
import { loadOracle } from "./oracle";

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);
const make = (text: string, kind: "plan" | "project" = "project") => {
  let id = 0; const core = createCore(null, { now: () => NOW, uid: () => `id${id++}` });
  const docId = core.dispatch({ do: "newDoc", kind, name: "Test", text }).docId!;
  return { core, docId, doc: () => core.doc(docId)!, go: (cmd: Command) => core.dispatch(cmd) };
};

test("a first visit gives the pages and settings the shipped app gives", () => {
  const o = loadOracle(null, NOW), was = JSON.parse(JSON.stringify(o.T.state())), mine = JSON.parse(JSON.stringify(migrate(null)));
  const tidy = (s: AppState) => ({ ...s, current: "", docs: s.docs.map((d) => ({ ...d, id: "", created: 0, updated: 0 })) });
  expect(tidy(mine)).toEqual(tidy(was)); o.close();
});
test("older shapes come up to date the way the shipped app does it", () => {
  const old = [
    { v: 2, current: "a", docs: [{ id: "a", kind: "plan", name: "P", text: "x - 5" }, { id: "b", kind: "project", name: "", text: "y - 2", progress: { y: 1 } }], settings: { pomo: 30 }, run: null },
    { v: 3, docs: [{ id: "a", kind: "project", name: "P", text: "A\n  b - 1", progress: { b: 1 }, folded: { a: true }, zoom: "a" }], settings: {} },
  ];
  for (const s of old) {
    const o = loadOracle(s, NOW), mine = migrate(s), was = JSON.parse(JSON.stringify(o.T.state()));
    const tidy = (x: any) => ({ ...x, docs: x.docs.map((d: any) => ({ ...d, updated: 0, created: 0 })) });
    expect(tidy(JSON.parse(JSON.stringify(createCore(mine, { now: () => NOW }).state)))).toEqual(tidy(was)); o.close();
  }
});
test("a newer version's state and fields nobody knows come through untouched, and the input isn't changed", () => {
  const s: any = JSON.parse(JSON.stringify(migrate(null)));
  s.v = 99; s.later = { a: 1 }; s.docs[0].shiny = [1]; s.settings.glow = "x"; s.docs[0].took = { k: { mins: 1, planned: 2, extra: 3 } };
  const before = JSON.stringify(s);
  const o = loadOracle(s, NOW), was = JSON.parse(JSON.stringify(o.T.state())), mine = JSON.parse(JSON.stringify(migrate(s))); o.close();
  expect(mine).toEqual(was); expect(mine).toMatchObject({ v: 99, later: { a: 1 }, settings: { glow: "x" } });
  expect([mine.docs[0].shiny, mine.docs[0].took]).toEqual([[1], s.docs[0].took]); expect(JSON.stringify(s)).toBe(before);
});
test("one change tells whoever watches once", () => {
  const { core, docId, go } = make("A - 2\nB - 1"); let n = 0; const off = core.subscribe(() => n++), v = core.version;
  go({ do: "check", docId, lines: [0] }); expect(n).toBe(1); expect(core.version).toBeGreaterThan(v);
  off(); go({ do: "check", docId, lines: [0] }); expect(n).toBe(1);
});
test("page commands", () => {
  const { core, docId, doc, go } = make("Launch\n  Copy - 6\n  Build - 1\nShip - 1");
  go({ do: "logPomodoro", docId, key: "launch › copy", index: 1 }); expect(doc().progress).toEqual({ "launch › copy": 2 });
  go({ do: "logPomodoro", docId, key: "launch › copy", index: 1 }); expect(doc().progress["launch › copy"]).toBe(1);
  go({ do: "planOneMore", docId, key: "launch › copy" }); expect(doc().text).toContain("Copy - 7");
  expect(go({ do: "split", docId, line: 1 })).toMatchObject({ ok: true, line: 2 }); expect(doc().text.split("\n")[2]).toBe("    ");
  go({ do: "text", docId, text: "Launch\n  Copy - 7\n  Build - 1\nShip - 1" });
  expect(go({ do: "move", docId, line: 1, dir: 1 })).toMatchObject({ ok: true, line: 2 });
  go({ do: "fold", docId, key: "launch" }); expect(core.view(doc()).hidden).toEqual([false, true, true, false]);
  expect(go({ do: "drop", docId, lines: [3], at: 1, depth: 1 })).toMatchObject({ ok: true }); expect(doc().folded).toEqual({});
  go({ do: "zoom", docId, key: "launch" }); expect(core.zoomTitle(doc())?.crumbs).toEqual([{ title: "Test", key: null }]);
  go({ do: "delete", docId }); expect(core.doc(docId)).toBeNull(); expect(core.state.current).not.toBe(docId);
  go({ do: "undelete" }); expect(core.doc(docId)?.name).toBe("Test"); expect(core.state.current).toBe(docId);
  expect(go({ do: "zoom", docId, key: "nope" }).ok).toBe(false); expect(go({ do: "rename", docId: "gone", name: "x" }).ok).toBe(false);
});
test("a keystroke on a 340-line page: parse, rows and colours", () => {
  const r = rng(7); let text = ""; while (text.split("\n").length < 340) text += pageText(r, 14) + "\n";
  text = text.split("\n").slice(0, 340).join("\n");
  for (const kind of ["project", "plan"] as const) {
    const { core, docId, doc, go } = make(text, kind), took: number[] = [];
    for (let i = 0; i < 60; i++) {
      const t = performance.now(); go({ do: "text", docId, text: `${text}\ntyping ${"x".repeat(i)}` });
      const d = doc(), raws = d.text.split("\n"); core.lines(d).forEach((l, k) => core.tokens(raws[k]!, kind, l)); core.rows(d);
      took.push(performance.now() - t);
    }
    const mid = took.sort((a, b) => a - b)[30]!; console.log(`${kind}: ${mid.toFixed(1)} ms, slowest ${took[59]!.toFixed(1)}`);
    expect(mid).toBeLessThan(8);
  }
});
test("a sync that takes the last page leaves a blank plan and keeps everything else", () => {
  const { core, go } = make("A - 1"); go({ do: "set", settings: { volume: 3 } });
  core.replace((s) => { s.docs = []; s.later = { a: 1 }; });
  expect(core.state.docs.map((d) => [d.kind, d.name, d.text])).toEqual([["plan", "Today", ""]]);
  expect(core.state).toMatchObject({ settings: { volume: 3 }, later: { a: 1 }, current: core.state.docs[0]!.id });
});
test("text from a live link carries progress along and counts as sync, told once", () => {
  const { core, docId, doc, go } = make("Copy - 3\nBuild - 2"); go({ do: "logPomodoro", docId, key: "copy", index: 1 });
  const why: string[] = []; core.subscribe((w) => why.push(w));
  core.replace(() => { go({ do: "text", docId, text: "Copy deck - 3\nBuild - 2" }); });
  expect(doc().progress).toEqual({ "copy deck": 2 }); expect(why).toEqual(["sync"]);
});
test("only an untouched sample is a sample", () => {
  const { core } = make("x"), [plan, project] = core.state.docs;
  expect(core.state.docs.map(isSample)).toEqual([true, true, false]);
  expect(isSample({ ...plan!, text: plan!.text + "x" })).toBe(false); expect(isSample({ ...project!, progress: { build: 1 } })).toBe(false);
});
test("a tag filter dims the other lines, a search hides them, and one that finds nothing dims the page", () => {
  const { core, doc } = make("Launch\n  Copy #deep - 1\n    a note\n  Build - 1\nShip - 1"), none = [false, false, false, false, false];
  expect(core.view(doc(), { tag: "deep" })).toMatchObject({ hidden: none, dim: [false, false, false, true, true] });
  expect(core.view(doc(), { search: "copy" })).toMatchObject({ hidden: [false, false, true, true, true], dim: none });
  expect(core.view(doc(), { search: "zebra" })).toMatchObject({ hidden: none, dim: [true, true, true, true, true] });
  expect(core.view(doc()).dim).toEqual(none);
});
