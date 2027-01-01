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
const WHOLE = ["/Work", "  /Site", "    Shots", "  Wire", "/Home", "  Hall", "Today", "Alpha", "Beta"];

test("folders first, then pages; a folder adds up its projects", () => {
  const o = open(); expect(tree(o)).toEqual(WHOLE);
  const num = (id: string) => el(o, `#sideTree .sr[data-n="${id}"] .num`).textContent;
  expect([num("f/Work"), num("f/Work/Site"), num("t"), num("a")]).toEqual(["4", "2", "20m", "2"]);
  click(o, "f/Work"); expect(tree(o)).toEqual(["/Work", "/Home", "  Hall", "Today", "Alpha", "Beta"]); expect(S(o).side.shut).toEqual(["Work"]);
  o.T.select("s"); expect(tree(o)).toEqual(WHOLE); o.close(); // going to a page opens the folders it's in
});
test("moves land where they're dropped, and each can be undone", () => {
  const o = open(), before = JSON.stringify([places(o), S(o).folders, S(o).docs.map((d: any) => d.id)]);
  const undone = () => { o.T.sideUndo(); expect(JSON.stringify([places(o), S(o).folders, S(o).docs.map((d: any) => d.id)])).toBe(before); expect(tree(o)).toEqual(WHOLE); };
  o.T.moveNodes(n(o, "a"), "Work", o.T.node("w")); expect(tree(o).slice(0, 5)).toEqual(["/Work", "  /Site", "    Shots", "  Wire", "  Alpha"]); undone();
  o.T.moveNodes(n(o, "a"), "Work", null); expect(tree(o).slice(3, 5)).toEqual(["  Alpha", "  Wire"]); undone();
  o.T.moveNodes(n(o, "b"), "", null); expect(tree(o).slice(-3)).toEqual(["Beta", "Today", "Alpha"]); undone();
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
  const o = open(); key(o, "ArrowUp"); expect(o.T.side.at).toBe("t"); key(o, "Home"); expect(o.T.side.at).toBe("f/Work");
  key(o, "ArrowLeft"); expect(tree(o)[1]).toBe("/Home"); key(o, "ArrowRight"); key(o, "ArrowRight"); expect(o.T.side.at).toBe("f/Work/Site");
  key(o, "ArrowDown"); key(o, "Tab", { shiftKey: true }); expect(places(o).s).toBe("Work"); key(o, "z", { metaKey: true, code: "KeyZ" }); expect(places(o).s).toBe("Work/Site");
  o.T.side.at = "b"; key(o, "ArrowUp", { altKey: true, shiftKey: true }); expect(tree(o).slice(-3)).toEqual(["Today", "Beta", "Alpha"]); key(o, "ArrowDown", { altKey: true, shiftKey: true }); expect(tree(o)).toEqual(WHOLE);
  key(o, "Home"); key(o, "F2"); const i = el(o, "#sideTree .edit") as HTMLInputElement; expect(i.value).toBe("Work"); i.value = "Jobs"; key(o, "Enter", {}, "#sideTree .edit");
  expect(S(o).folders).toEqual(["Jobs", "Jobs/Site", "Home"]); expect(places(o)).toMatchObject({ w: "Jobs", s: "Jobs/Site" }); key(o, "z", { metaKey: true, code: "KeyZ" }); expect(tree(o)).toEqual(WHOLE);
  key(o, "End"); key(o, "Backspace"); expect(tree(o)).toEqual(WHOLE.slice(0, -1)); o.T.sideUndo(); expect(tree(o)).toEqual(WHOLE); o.close();
});
test("several at once: what's inside a selected folder isn't moved twice", () => {
  const o = open(); click(o, "s"); click(o, "f/Work", { metaKey: true }); click(o, "b", { metaKey: true }); key(o, "Backspace");
  expect(S(o).docs.map((d: any) => d.id)).toEqual(["t", "a", "h"]); expect(S(o).folders).toEqual(["Home"]); o.T.sideUndo(); expect(tree(o)).toEqual(WHOLE); o.close();
});
test("your plans start pinned; after you change the pins, they're yours", () => {
  const o = open(); expect(o.T.pinIds()).toEqual(["t"]);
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
