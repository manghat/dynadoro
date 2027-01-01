// The shipped app's sidebar: folders and pages, dragging's moves, undo, pins, jump and the keys (docs/PRODUCT.md "Folders and the map").
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { loadOracle, type Oracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 1, 9, 0, 0);
const p = (id: string, kind: string, name: string, dir = "", text = "x - 2") => ({ id, kind, name, text, progress: {}, dir });
const open = (more = {}) => loadOracle({ v: 4, current: "a", settings: {}, folders: ["Work", "Work/Site", "Home"], docs: [
  p("t", "plan", "Today", "", "x - 20"), p("a", "project", "Alpha"), p("b", "project", "Beta"), p("w", "project", "Wire", "Work"), p("s", "project", "Shots", "Work/Site"), p("h", "project", "Hall", "Home"),
], ...more }, NOW);
const el = (o: Oracle, q: string) => (o.doc.querySelector(q) as HTMLElement);
/** The tree as you see it: one line a row, indented. */
const tree = (o: Oracle) => [...o.doc.querySelectorAll("#sideTree .sr")].map((r) => `${"  ".repeat(+(r as HTMLElement).dataset.d!)}${r.classList.contains("folder") ? "/" : ""}${[...(r.querySelector(".nm")?.childNodes ?? [])].filter((x) => x.nodeName !== "SMALL").map((x) => x.textContent).join("") || "[name]"}`);
const S = (o: Oracle) => o.T.state(), places = (o: Oracle) => Object.fromEntries(S(o).docs.map((d: any) => [d.id, d.dir]));
const key = (o: Oracle, k: string, more = {}, on = "#sideTree") => el(o, on).dispatchEvent(new (o.doc.defaultView as any).KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
const click = (o: Oracle, id: string, more = {}) => el(o, `#sideTree .sr[data-n="${id}"] .nm`).dispatchEvent(new (o.doc.defaultView as any).MouseEvent("click", { bubbles: true, ...more }));
const n = (o: Oracle, ...ids: string[]) => ids.map((id) => o.T.node(id));
const WHOLE = ["/Work", "  /Site", "    Shots", "  Wire", "/Home", "  Hall", "Alpha", "Beta"]; // a plan has its place above: #sidePlans

test("folders first, then pages; a folder adds up its projects", () => {
  const o = open(); expect(tree(o)).toEqual(WHOLE);
  const num = (id: string) => el(o, `#sideTree .sr[data-n="${id}"] .num`).textContent;
  expect([num("f/Work"), num("f/Work/Site"), num("a")]).toEqual(["4", "2", "2"]); expect(el(o, '#sidePlans .sr[data-n="t"] .num').textContent).toBe("20m");
  click(o, "f/Work"); expect(tree(o)).toEqual(["/Work", "/Home", "  Hall", "Alpha", "Beta"]); expect(S(o).side.shut).toEqual(["Work"]);
  o.T.select("s"); expect(tree(o)).toEqual(WHOLE); o.close(); // going to a page opens the folders it's in
});
test("moves land where they're dropped, and each can be undone", () => {
  const o = open(), before = JSON.stringify([places(o), S(o).folders, S(o).docs.map((d: any) => d.id)]);
  const undone = () => { o.T.sideUndo(); expect(JSON.stringify([places(o), S(o).folders, S(o).docs.map((d: any) => d.id)])).toBe(before); expect(tree(o)).toEqual(WHOLE); };
  o.T.moveNodes(n(o, "a"), "Work", o.T.node("w")); expect(tree(o).slice(0, 5)).toEqual(["/Work", "  /Site", "    Shots", "  Wire", "  Alpha"]); undone();
  o.T.moveNodes(n(o, "a"), "Work", null); expect(tree(o).slice(3, 5)).toEqual(["  Alpha", "  Wire"]); undone();
  o.T.moveNodes(n(o, "b"), "", null); expect(tree(o).slice(-2)).toEqual(["Beta", "Alpha"]); undone();
  o.T.moveNodes(n(o, "f/Home"), "", null); expect(tree(o).slice(0, 2)).toEqual(["/Home", "  Hall"]); undone();
  o.T.moveNodes(n(o, "f/Work/Site", "b"), "Home", "end"); expect(S(o).folders).toEqual(["Work", "Home", "Home/Site"]); expect(places(o)).toMatchObject({ s: "Home/Site", b: "Home" }); undone();
  o.T.moveNodes(n(o, "f/Work"), "Work/Site", "end"); expect(tree(o)).toEqual(WHOLE); o.close(); // not inside itself
});
test("deleting a folder takes its pages, and undo brings all of it back", () => {
  const o = open({ current: "s" }); o.T.removeNodes(n(o, "f/Work"));
  expect(S(o).docs.map((d: any) => d.id)).toEqual(["t", "a", "b", "h"]); expect(S(o).folders).toEqual(["Home"]); expect(S(o).current).toBe("h");
  // A page that came meanwhile stays.
  o.T.addFolder("New"); o.T.sideUndo();
  expect(places(o)).toEqual({ t: "", a: "", b: "", w: "Work", s: "Work/Site", h: "Home" }); expect(S(o).folders).toEqual(["Work", "Work/Site", "Home", "New"]); expect(S(o).current).toBe("s"); o.close();
});
test("undo after a later change puts back only what the move did", () => {
  const o = open(); o.T.moveNodes(n(o, "a"), "Work", "end"); o.T.onDocText(o.T.node("a").doc, "x - 2\ny - 1"); o.T.movePages(["b"], "Home"); o.T.sideUndo();
  expect(places(o)).toMatchObject({ a: "", b: "Home" }); expect(o.T.node("a").doc.text).toBe("x - 2\ny - 1"); o.close();
});
test("the keys: walk, fold, move, rename, delete, undo", () => {
  const o = open(); key(o, "ArrowUp"); expect(o.T.side.at).toBe("h"); key(o, "Home"); expect(o.T.side.at).toBe("f/Work");
  key(o, "ArrowLeft"); expect(tree(o)[1]).toBe("/Home"); key(o, "ArrowRight"); key(o, "ArrowRight"); expect(o.T.side.at).toBe("f/Work/Site");
  key(o, "ArrowDown"); key(o, "Tab", { shiftKey: true }); expect(places(o).s).toBe("Work"); key(o, "z", { metaKey: true, code: "KeyZ" }); expect(places(o).s).toBe("Work/Site");
  o.T.side.at = "b"; key(o, "ArrowUp", { altKey: true, shiftKey: true }); expect(tree(o).slice(-2)).toEqual(["Beta", "Alpha"]); key(o, "ArrowDown", { altKey: true, shiftKey: true }); expect(tree(o)).toEqual(WHOLE);
  key(o, "Home"); key(o, "F2"); const i = el(o, "#sideTree .edit") as HTMLInputElement; expect(i.value).toBe("Work"); i.value = "Jobs"; key(o, "Enter", {}, "#sideTree .edit");
  expect(S(o).folders).toEqual(["Jobs", "Jobs/Site", "Home"]); expect(places(o)).toMatchObject({ w: "Jobs", s: "Jobs/Site" }); key(o, "z", { metaKey: true, code: "KeyZ" }); expect(tree(o)).toEqual(WHOLE);
  key(o, "End"); key(o, "Backspace"); expect(tree(o)).toEqual(WHOLE.slice(0, -1)); o.T.sideUndo(); expect(tree(o)).toEqual(WHOLE); o.close();
});
test("several at once: what's inside a selected folder isn't moved twice", () => {
  const o = open(); click(o, "s"); click(o, "f/Work", { metaKey: true }); click(o, "b", { metaKey: true }); key(o, "Backspace");
  expect(S(o).docs.map((d: any) => d.id)).toEqual(["t", "a", "h"]); expect(S(o).folders).toEqual(["Home"]); o.T.sideUndo(); expect(tree(o)).toEqual(WHOLE); o.close();
});
test("pins are projects, numbered after the plans; a plan pinned before is kept", () => {
  const o = open({ settings: { pins: ["t"] } }); expect(o.T.pinIds()).toEqual([]); expect(o.T.shelfIds()).toEqual(["t"]);
  el(o, '#sideTree .sr[data-n="w"]').dispatchEvent(new (o.doc.defaultView as any).MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  [...o.doc.querySelectorAll(".side-menu button")].find((b) => b.textContent!.startsWith("Pin"))!.dispatchEvent(new (o.doc.defaultView as any).MouseEvent("click", { bubbles: true }));
  expect(S(o).settings.pins).toEqual(["t", "w"]); o.doc.dispatchEvent(new (o.doc.defaultView as any).KeyboardEvent("keydown", { key: "2", metaKey: true, bubbles: true })); expect(S(o).current).toBe("w"); o.close();
});
test("jump: words of a name or its folders; or makes a page, with the folders on the way", () => {
  const o = open(), box = el(o, "#sideJump") as HTMLInputElement, type = (v: string) => { box.focus(); box.value = v; box.dispatchEvent(new (o.doc.defaultView as any).Event("input", { bubbles: true })); };
  type("work sho"); expect(tree(o)).toEqual(["Shots", "New project “work sho”"]); key(o, "Enter", {}, "#sideJump"); expect(S(o).current).toBe("s"); expect(box.value).toBe("");
  type("work / Print / Cards"); key(o, "Enter", { shiftKey: true }, "#sideJump");
  const d = S(o).docs.find((x: any) => x.name === "Cards"); expect(d).toMatchObject({ kind: "project", dir: "Work/Print" }); expect(S(o).current).toBe(d.id); expect(S(o).folders).toContain("Work/Print"); o.close();
});
test("names are shown as written, never as markup", () => {
  const o = open({ docs: [p("a", "project", '<img src=x onerror="1">', 'A "b" <i>')], folders: ['A "b" <i>'] });
  expect(tree(o)).toEqual(['/A "b" <i>', '  <img src=x onerror="1">']); expect(o.doc.querySelector("#side img, #side i")).toBeNull(); click(o, 'f/A \\"b\\" <i>'); expect(tree(o)).toHaveLength(1); o.close();
});
test("a link to a line elsewhere goes to that line, not to the sidebar", () => {
  const o = open(); const b = o.doc.createElement("button"); b.dataset.goto = "w:0"; o.doc.body.append(b);
  const errs: unknown[] = []; (o.doc.defaultView as any).addEventListener("error", (e: any) => errs.push(e.message));
  b.click(); expect(errs).toEqual([]); expect(S(o).current).toBe("w"); o.close();
});
test("no two functions of the app share a name: the later one would quietly replace the other", () => {
  const names = [...readFileSync(new URL("../../../web/app.js", import.meta.url), "utf8").matchAll(/^ {2}(?:async )?function ([\w$]+)/gm)].map((m) => m[1]);
  expect(names.filter((x, i) => names.indexOf(x) !== i)).toEqual([]);
});

// ─── The map ───
const DAY = 864e5;
const openMap = (more = {}) => {
  const o = loadOracle({ v: 4, current: "a", settings: {}, folders: ["Work", "Home"], docs: [
    p("t", "plan", "Today", "", "Email - 20"), { ...p("a", "project", "Alpha", "", "✓ Zero - 1\nOne - 2\nTwo - 1"), updated: NOW }, { ...p("w", "project", "Wire", "Work", "Cut - 3"), updated: NOW - 20 * DAY }, { ...p("h", "project", "Hall", "Home", "✓ Paint - 1"), updated: NOW },
  ], ...more }, NOW);
  o.T.setMap(true); return o;
};
const cell = (o: Oracle, id: string, c: string) => el(o, `#sideTree .sr[data-n="${id}"] .${c}`)?.textContent ?? "";
const text = (o: Oracle, id: string) => S(o).docs.find((d: any) => d.id === id)?.text;
const on = (o: Oracle) => o.doc.body.classList.contains("map");
test("the map: each project's next step, when it was touched and what's left, beside the lists", () => {
  const o = openMap(); expect(on(o)).toBe(true); expect(tree(o)).toEqual(["/Work", "  Wire", "/Home", "  Hall", "Alpha"]);
  expect(["c2", "c3", "c4"].map((c) => cell(o, "a", c))).toEqual(["One+1", "", "today"]); expect(cell(o, "w", "c4")).toBe("3 weeks"); expect(cell(o, "h", "c2")).toBe("Done");
  expect(el(o, "#mapTop h1").textContent).toBe("6 pomodoros left in 2 projects"); expect(el(o, '[data-day="0"] .tt').textContent).toBe("Email");
  (el(o, '[data-show="quiet"]') as HTMLElement).click(); expect(tree(o)).toEqual(["/Work", "  Wire"]);
  key(o, "Escape"); expect(on(o)).toBe(false); expect(S(o).current).toBe("a"); o.close();
});
test("the map: a number plans the next step that isn't planned, and each can be undone", () => {
  const o = openMap(); key(o, "1"); expect(text(o, "t")).toBe("Email - 20\n[[Alpha › One]] - 2p"); expect(cell(o, "a", "c3")).toBe("Today");
  key(o, "1"); expect(text(o, "t")).toContain("[[Alpha › Two]] - 1p"); key(o, "1"); expect(text(o, "t").split("\n")).toHaveLength(3); expect(el(o, "#note").textContent).toContain("planned already");
  (el(o, '[data-show="free"]') as HTMLElement).click(); expect(tree(o)).toEqual(["/Work", "  Wire"]);
  key(o, "z", { metaKey: true, code: "KeyZ" }); key(o, "z", { metaKey: true, code: "KeyZ" }); expect(text(o, "t")).toBe("Email - 20"); expect(on(o)).toBe(true); o.close();
});
test("the map: off a list with ×, and undo leaves a list that changed since alone", () => {
  const o = openMap(); key(o, "1"); (el(o, ".dl .off") as HTMLElement).click(); expect(text(o, "t")).toBe("Email - 20"); o.T.sideUndo(); expect(text(o, "t")).toContain("Alpha › One");
  o.T.onDocText(o.T.node("t").doc, `${text(o, "t")}\nCall - 5`); o.T.sideUndo(); expect(text(o, "t")).toContain("Call - 5"); expect(text(o, "t")).toContain("Alpha › One"); o.close();
});
test("a folder set aside is out of the totals, and keeps being so under its new name", () => {
  const o = openMap(); o.T.setAside("Work", true); expect(el(o, "#mapTop h1").textContent).toBe("3 pomodoros left in 1 project"); expect(cell(o, "f/Work", "num")).toBe("3");
  o.T.moveNodes(n(o, "f/Work"), "Home", "end"); expect(S(o).settings.aside).toEqual(["Home/Work"]); expect(cell(o, "f/Home", "num")).toBe("✓");
  o.T.sideUndo(); expect(S(o).settings.aside).toEqual(["Work"]); o.close();
});
test("the map goes when you go somewhere, and stays when the page behind it is deleted", () => {
  const go: [string, (o: Oracle) => void][] = [["Open on a row", (o) => (el(o, '.sr[data-n="w"] .go') as HTMLElement).click()], ["Open, for the page behind it", (o) => (el(o, '.sr[data-n="a"] .go') as HTMLElement).click()], ["↵", (o) => key(o, "Enter")], ["a project with nothing to show", (o) => click(o, "h")], ["a step", (o) => { click(o, "a"); (el(o, ".sr.step .nm") as HTMLElement).click(); }], ["Settings", (o) => o.press("settings")], ["⌘\\", (o) => o.press("side")], ["a line on a list", (o) => (el(o, ".dl .tt") as HTMLElement).click()]];
  for (const [what, f] of go) { const o = openMap(); f(o); expect(on(o), what).toBe(false); o.close(); }
  const o = openMap(); o.T.removeNodes(n(o, "a")); expect(on(o)).toBe(true); o.T.sideUndo(); expect(on(o)).toBe(true); expect(tree(o)).toContain("Alpha"); o.close();
});

// ─── Shortcuts ───
test("letters in the sidebar are still the page's: F and E do what the list says", () => {
  const o = open(); click(o, "a"); key(o, "f"); expect(el(o, "#sideJump")).toHaveProperty("value", ""); expect(o.T.side.jumping).toBe(false); o.close();
});
test("the shortcuts list is searched by what a key does, as it's drawn, or as it's said", () => {
  const o = open(), what = (q: string) => o.T.findKeys(q).flatMap((x: any) => x[1].map((r: any) => r[1]));
  expect(what("pause")).toEqual(["Pause or resume", "Pause or resume"]);
  for (const q of ["⌘P", "cmd p", "cmd+p", "Command P"]) expect(what(q), q).toContain("Pause or resume");
  expect(what("cmd p")).toEqual(["Pause or resume", "End the timer"]); expect(what("⇧⌘\\")).toEqual(["The map: every project at once"]); expect(what("zzz")).toEqual([]);
  expect(what("sidebar rename")).toEqual(["Rename"]); o.close();
});
test("no two things in one section of the list share a key", () => {
  const o = open(); for (const [h, rows] of o.T.findKeys("")) { const k = rows.flatMap((r: any) => r[0].split(/\s{2,}/)); expect(k.filter((x: string, i: number) => k.indexOf(x) !== i), h).toEqual([]); } o.close();
});
test("the map: a click anywhere on a project shows its steps, and another puts them away", () => {
  const o = openMap(), steps = () => [...o.doc.querySelectorAll(".sr.step .nm")].map((x) => x.textContent);
  for (const at of [".nm", ".g.tw", ".c2", ".c4", ".bar", ".num"]) { const hit = () => el(o, `.sr[data-n="a"] ${at}`).dispatchEvent(new (o.doc.defaultView as any).MouseEvent("click", { bubbles: true })); hit(); expect(steps(), at).toEqual(["One", "Two"]); expect(on(o)).toBe(true); hit(); expect(steps(), at).toEqual([]); }
  const all = () => el(o, "#mapAll"); click(o, "f/Work"); all().click(); expect(steps()).toEqual(["Cut", "One", "Two"]); expect(all().textContent).toBe("Hide all steps");
  o.T.setMap(false); o.T.setMap(true); expect(steps()).toHaveLength(3); all().click(); expect(steps()).toEqual([]); o.close();
});
test("renaming a pinned page whose folder is folded opens the folder", () => {
  const o = open({ settings: { pins: ["w"] } }); click(o, "f/Work"); expect(tree(o)).not.toContain("  Wire");
  o.T.editRow(o.T.node("w")); expect((el(o, "#sideTree .edit") as HTMLInputElement).value).toBe("Wire"); o.close();
});
test("signed in, the first page in a folder waits for a yes about other Macs, once", () => {
  const o = open(), dlg = el(o, "#folderDlg") as HTMLDialogElement;
  dlg.showModal = () => { dlg.setAttribute("open", ""); };
  const answer = (v: string) => { dlg.removeAttribute("open"); dlg.returnValue = v; dlg.dispatchEvent(new (o.doc.defaultView as any).Event("close")); };
  o.T.signIn({ email: "you@example.com" });
  const asks = (go: () => void) => { const was = JSON.stringify([places(o), S(o).folders, S(o).docs.length]); go(); expect(dlg.hasAttribute("open")).toBe(true); expect(JSON.stringify([places(o), S(o).folders, S(o).docs.length])).toBe(was); answer(""); expect(JSON.stringify([places(o), S(o).folders, S(o).docs.length])).toBe(was); };
  const jump = () => { const i = el(o, "#sideJump") as HTMLInputElement; i.value = "New / Page"; i.dispatchEvent(new (o.doc.defaultView as any).Event("input", { bubbles: true })); key(o, "Enter", { shiftKey: true }, "#sideJump"); };
  asks(() => o.T.newFolder("")); asks(() => o.T.moveNodes(n(o, "a"), "Work", "end")); asks(jump);
  // Out of a folder, or around in the same one, is fine.
  o.T.moveNodes(n(o, "h"), "", "end"); expect(places(o).h).toBe(""); o.T.moveNodes(n(o, "w"), "Work", "end"); expect(dlg.hasAttribute("open")).toBe(false);
  o.T.moveNodes(n(o, "a"), "Work", "end"); answer("ok"); expect(places(o).a).toBe("Work"); expect(S(o).settings.foldersOk).toBe(true);
  o.T.moveNodes(n(o, "b"), "Work", "end"); expect(places(o).b).toBe("Work"); jump(); expect(S(o).folders).toContain("New"); expect(dlg.hasAttribute("open")).toBe(false); o.close();
});
