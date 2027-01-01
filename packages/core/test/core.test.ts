// The way in: createCore, migrate, commands and what comes back untouched.
import { expect, test } from "vitest";
import { createCore, isSample, migrate, type AppState, type Command, type CoreHost } from "../src/index";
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
  // "Things to try" is kept apart from the pages on the web (apps/web/src/state/tried.ts).
  expect(was.tryDay).toEqual({ did: [], away: false }); delete was.tryDay;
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
/** A core whose clock the test moves, with what it said to the outside. */
function running(text: string, kind: "plan" | "project", settings: Partial<AppState["settings"]> = {}, host: Partial<CoreHost> = {}) {
  let now = NOW; const cues: string[] = [], moments: any[] = [];
  const core = createCore(null, { now: () => now, cue: (x) => cues.push(x), celebrate: (x) => moments.push(x), ...host });
  core.dispatch({ do: "set", settings: { startNext: "auto", earlyFinish: "won", autoBreak: true, ...settings } });
  const docId = core.dispatch({ do: "newDoc", kind, name: "Test", text }).docId!;
  return { core, docId, cues, moments, go: (cmd: Command) => core.dispatch(cmd), pass: (min: number) => { now += min * 60000; core.tick(); } };
}
test("asleep for hours: every block that ended is passed, once", () => {
  const { core, docId, go, pass, cues } = running("A - 20\nbreak - 5\nB - 10", "plan");
  go({ do: "start", docId }); cues.length = 0; pass(300);
  expect(core.run()).toMatchObject({ phase: "done", title: "That's the plan. All done" }); expect(cues).toEqual(["done"]);
  const v = core.version; pass(1); expect(core.version).toBe(v);
});
test("a block waits when you're away, and not when you're here or on another device", () => {
  let seen = NOW, quiet = false; const at = (startNext: "away" | "ask") => { const x = running("A - 20\nB - 10", "plan", { startNext }, { lastActive: () => seen, quiet: () => quiet }); x.go({ do: "start", docId: x.docId }); x.cues.length = 0; x.pass(20.1); return x; };
  let x = at("away"); expect(x.core.run()).toMatchObject({ held: true, title: "B", until: "ready when you are" }); expect(x.core.rows(x.core.doc(x.docId)!)[1]!.band).toBe("held"); expect(x.cues).toEqual(["held"]);
  x.go({ do: "toggle" }); expect(x.core.run()).toMatchObject({ held: false, phase: "running", remainingMs: 600000 });
  seen = NOW + 19 * 60000; x = at("away"); expect(x.core.run()!.held).toBe(false);
  seen = NOW; quiet = true; x = at("away"); expect(x.core.run()!.held).toBe(false); expect(x.cues).toEqual([]);
  expect(at("ask").core.run()!.held).toBe(true);
});
test("switching or ending a running block asks first, for three seconds", () => {
  const { core, docId, go, pass } = running("A - 20\nB - 10", "plan");
  go({ do: "start", docId, line: 0 }); const other = { do: "start", docId, line: 1 } as const;
  expect(go(other)).toMatchObject({ ok: false, confirm: true }); pass(0.1); expect(go(other).confirm).toBe(true); expect(go(other).ok).toBe(true); expect(core.run()!.title).toBe("B");
  expect(go({ do: "end" }).confirm).toBe(true); expect(go({ do: "end" }).ok).toBe(true); expect(core.run()).toBeNull();
});
test("typing on the running line settles before the timer follows; checking it off is at once", () => {
  const { core, docId, go, pass } = running("A - 30\nB - 10", "plan");
  go({ do: "start", docId }); pass(10); go({ do: "text", docId, text: "A - 4\nB - 10" }); pass(0.01); go({ do: "text", docId, text: "A - 45\nB - 10" }); pass(0.03);
  expect(core.run()).toMatchObject({ title: "A" }); expect(core.clock()!.text).toBe("34:58");
  go({ do: "check", docId, lines: [0] }); expect(core.run()).toMatchObject({ won: true, title: "A, done." });
});
test("celebrates a step, a branch, a project and a plan", () => {
  const p = running("A - 20", "plan"); p.go({ do: "start", docId: p.docId }); p.go({ do: "done" }); expect(p.moments).toEqual([{ kind: "step", docId: p.docId, key: "a", title: "A", nth: 1 }]);
  p.pass(21); expect(p.moments[1]).toEqual({ kind: "plan", docId: p.docId });
  const j = running("Launch\n  Copy - 1\nShip - 1", "project"); j.go({ do: "start", docId: j.docId }); j.go({ do: "done" }); j.pass(40);
  expect(j.moments.map((m) => [m.kind, m.title])).toEqual([["step", "Copy"], ["branch", "Launch"]]);
  j.go({ do: "startStep", docId: j.docId, key: "ship" }); j.go({ do: "done" }); expect(j.moments.slice(2).map((m) => m.kind)).toEqual(["step", "project"]);
});
test("? now, once the plan's last block is won, says so instead of failing", () => {
  const { core, docId, go, pass } = running("A - 20\nB - 10\n? now", "plan"); go({ do: "start", docId }); pass(21); go({ do: "done" });
  expect(core.run()!.won).toBe(true);
  expect(core.rows(core.doc(docId)!)[2]!.parts).toMatchObject([{ k: "text", text: "not running" }]);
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
    // The quicker quarter: what the code costs, not how busy this machine is.
    const mid = took.sort((a, b) => a - b)[15]!; console.log(`${kind}: ${mid.toFixed(1)} ms, slowest ${took[59]!.toFixed(1)}`);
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
test("a running plan follows its page when the edit came by sync, and that isn't reported as someone's change here", () => {
  const { core, docId, go, pass } = running("A - 30\nB - 10", "plan"), why: string[] = [];
  go({ do: "start", docId }); pass(10); core.subscribe((w) => why.push(w));
  core.replace((s) => { s.docs.find((d) => d.id === docId)!.text = "A - 45\nB - 10"; }); pass(0.03);
  expect(core.clock()!.text).toBe("34:59"); expect(why).not.toContain("local");
});
test("an edit made here still counts as made here when a sync lands before it settles", () => {
  const { core, docId, go, pass } = running("A - 30\nB - 10", "plan"), why: string[] = [];
  go({ do: "start", docId }); pass(10); go({ do: "text", docId, text: "A - 45\nB - 10" }); core.subscribe((w) => why.push(w));
  core.replace(() => {}); pass(0.03);
  expect(core.clock()!.text).toBe("34:59"); expect(why).toContain("local");
});
test("the clock ending a block is the clock, not a person", () => {
  const { core, docId, go, pass } = running("A - 20\nB - 10\nC - 5", "plan"), why: string[] = [];
  go({ do: "start", docId }); core.subscribe((w) => why.push(w)); pass(21); pass(300);
  expect(core.run()!.phase).toBe("done"); expect(why.length).toBeGreaterThan(0); expect(new Set(why)).toEqual(new Set(["tick"]));
});
test("what the timer asks about can be found from anywhere, and answered", () => {
  const { core, docId, go, pass } = running("Notes\nCopy - 1\nShip - 1", "project"); expect(core.ask()).toBeNull();
  go({ do: "start", docId }); pass(26);
  const a = core.ask()!; expect(a).toMatchObject({ docId, line: 1, title: "Copy", key: "copy" });
  go(a.actions[0]!.cmd); expect(core.ask()).toBeNull(); expect(core.doc(docId)!.text.split("\n")[1]).not.toBe("Copy - 1");
});
test("someone typing on another device: the timer waits until they pause", () => {
  const { core, docId, go, pass } = running("A - 30\nB - 10", "plan"), type = (text: string) => core.replace((s) => { s.docs.find((d) => d.id === docId)!.text = text; });
  go({ do: "start", docId }); pass(10); type("A - 44\nB - 10"); pass(0.015); type("A - 4\nB - 10"); pass(0.01);
  expect(core.run()).toMatchObject({ title: "A" }); type("A - 45\nB - 10"); pass(0.025); expect(core.clock()!.text).toBe("34:57");
});
test("the running line checked off through a live link: the timer follows after the usual quiet, and it isn't this device's doing", () => {
  const { core, docId, go, pass } = running("A - 30\nB - 10", "plan"), why: string[] = [];
  go({ do: "start", docId }); pass(10); core.subscribe((w) => why.push(w));
  core.replace(() => { go({ do: "text", docId, text: "✓ A - 30\nB - 10" }); }); expect(core.run()).toMatchObject({ won: false, title: "A" });
  pass(0.03); expect(core.run()!.won).toBe(true); expect(why).not.toContain("local");
});

/** A plan whose first block's time is up, with the next one waiting (or running) and the question open. */
const asking = (text = "Write - 20\nBuild - 30", startNext: "ask" | "auto" = "ask") => {
  const x = running(text, "plan", { startNext }), { core, docId } = x, page = () => core.doc(docId)!;
  x.go({ do: "start", docId }); x.pass(20.02);
  const chip = (line = 0) => core.rows(page())[line]!.parts.find((p) => p.k === "ask");
  expect(core.ask()).toMatchObject({ key: "write", line: 0 });
  return { ...x, page, chip, type: (t: string) => { x.go({ do: "text", docId, text: t }); } };
};
const took = [{ key: "writeup", mins: 20, planned: 20, breaks: 0 }];
test("a line that's asking keeps its question through a new name, and through undoing it", () => {
  const { core, docId, page, chip, type, pass } = asking();
  for (const t of ["Writeu", "Writeup"]) type(`${t} - 20\nBuild - 30`);
  for (const _ of [0, 1]) { expect(core.ask()).toMatchObject({ docId, key: "writeup", title: "Writeup", line: 0 }); expect(chip()).toMatchObject({ open: true, label: "time's up" }); pass(0.03); }
  expect(core.state.run).toMatchObject({ ask: { key: "writeup", title: "Writeup" }, log: [{ key: "writeup", mins: 20, planned: 20 }] });
  expect(core.run()).toMatchObject({ held: true, title: "Build" });
  type("Write - 20\nBuild - 30"); pass(0.03); expect(core.ask()).toMatchObject({ key: "write", title: "Write" }); expect(chip()).toMatchObject({ open: true }); expect(page().took).toEqual({ write: { mins: 20, planned: 20 } });
});
test("a line that's asking keeps its question through a tag, a word replaced, a new parent name and a line above", () => {
  const { core, type, pass, chip } = asking();
  for (const t of ["Write #", "Write #deep", "Write"]) { type(`${t} - 20\nBuild - 30`); pass(0.03); expect(core.ask(), t).toMatchObject({ line: 0 }); expect(chip(), t).toMatchObject({ open: true }); }
  for (const t of ["", "D", "Draft"]) type(`${t} - 20\nBuild - 30`); pass(0.03); expect(core.ask()).toMatchObject({ title: "Draft" });
  type("Note\nDraft - 20\nBuild - 30"); type("Note\nDraft it - 20\nBuild - 30"); pass(0.03); expect(core.ask()).toMatchObject({ title: "Draft it", line: 1 });
  const y = running("Post\n  Write - 20\nBuild - 30", "plan"); y.go({ do: "start", docId: y.docId }); y.pass(21);
  y.go({ do: "text", docId: y.docId, text: "Blog post\n  Write - 20\nBuild - 30" }); expect(y.core.ask()).toMatchObject({ line: 1, title: "Write" });
});
test("answered later, then renamed: the line still says it's due, and can still be answered", () => {
  const { core, docId, chip, type, go, pass, page } = asking(); go({ do: "answer", docId, key: "write", with: "later" });
  type("Writeup - 20\nBuild - 30"); pass(0.03); expect(core.ask()).toBeNull(); expect(chip()).toMatchObject({ open: false, label: "done?", key: "writeup" });
  expect(go({ do: "answer", docId, key: "writeup", with: "done" }).ok).toBe(true); expect(page().text).toBe("✓ Writeup - 20\nBuild - 30");
});
test("ten more minutes, then renamed: they're still extra time, not more planned", () => {
  const { core, docId, type, go, pass } = asking(); go({ do: "answer", docId, key: "write", with: "more" }); pass(1);
  type("Writeup - 20\nBuild - 30"); pass(9.1);
  expect(core.state.run!.log).toEqual([...took, { key: "writeup", mins: 10, planned: 0, breaks: 0 }]); expect(core.ask()).toMatchObject({ key: "writeup" });
});
test("renamed on another device: a live link, the page alone, and with a Mac's run that kept the old name", () => {
  const link = asking(), next = "Writeup - 20\nBuild - 30"; link.core.replace(() => link.type(next)); link.pass(0.03);
  const alone = asking(), put = (x: typeof alone, run?: any) => x.core.replace((s) => { s.docs.find((d) => d.id === x.docId)!.text = next; if (run) s.run = run; }); put(alone); alone.pass(0.03);
  const mac = asking(); put(mac, JSON.parse(JSON.stringify(mac.core.state.run))); mac.pass(0.03);
  for (const x of [link, alone, mac]) { expect(x.core.ask()).toMatchObject({ key: "writeup", title: "Writeup" }); expect(x.chip()).toMatchObject({ open: true }); expect(x.core.state.run!.log).toEqual(took); }
});
test("a project step that's asking keeps its question through a new name", () => {
  const { core, docId, go, pass } = running("Copy - 1\nShip - 1", "project"); go({ do: "start", docId }); pass(26);
  go({ do: "text", docId, text: "Copy deck - 1\nShip - 1" }); expect(core.ask()).toMatchObject({ key: "copy deck", title: "Copy deck" });
});
test("a Mac that gets the renamed page and run shows the question on the line", () => {
  const { core, docId, type, pass } = asking(); type("Writeup - 20\nBuild - 30"); pass(0.03);
  const o = loadOracle(null, NOW + 21 * 60000), h = o.T.syncHost, copy = (x: unknown) => JSON.parse(JSON.stringify(x)), d = core.doc(docId)!;
  h.apply({ pages: { ...h.pages(), [docId]: copy(d) }, order: [...h.order(), docId], run: { v: copy(core.state.run) } });
  const S = o.T.state(), doc = S.docs.find((x: any) => x.id === docId);
  expect(o.strip(o.T.ledgerRows(doc)[0].html)).toContain("time's up"); expect(o.strip(o.T.notesHTML("pop", "ask"))).toContain("Writeup");
  expect(Object.keys(copy(core.state.run)).sort()).toEqual(Object.keys(copy(S.run)).sort()); o.close();
});
test("the shipped app does the same with a new name on a line that's asking, and with ? now after the last block", () => {
  const copy = (x: unknown) => JSON.parse(JSON.stringify(x));
  const x = asking("Write - 20\nBuild - 30\n? now"), o = loadOracle(copy(x.core.state), NOW + 20.02 * 60000), S = o.T.state(), doc = S.docs.find((d: any) => d.id === x.docId);
  for (const t of ["Writeup", "Writeup #deep", "Write"]) {
    x.type(`${t} - 20\nBuild - 30\n? now`); o.T.onDocText(doc, `${t} - 20\nBuild - 30\n? now`);
    expect(o.strip(o.T.ledgerRows(doc)[0].html), t).toContain("time's up"); expect(x.chip(), t).toMatchObject({ open: true, label: "time's up" });
    for (const k of ["ask", "log", "more"]) expect(copy(x.core.state.run)[k], `${t}: ${k}`).toEqual(copy(S.run)[k]);
  }
  o.close();
  const y = running("A - 20\nB - 10\n? now", "plan"); y.go({ do: "start", docId: y.docId }); y.pass(21); y.go({ do: "done" });
  const p = loadOracle(copy(y.core.state), NOW + 21 * 60000), was = p.T.state().docs.find((d: any) => d.id === y.docId);
  expect(p.strip(p.T.ledgerRows(was)[2].html)).toBe("not running"); expect(y.core.rows(y.core.doc(y.docId)!)[2]!.parts).toMatchObject([{ text: "not running" }]); p.close();
});
