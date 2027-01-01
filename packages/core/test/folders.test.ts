// Folders: the port against web/sync/merge.js, and the shipped app's side of pages on disk (docs/ARCHITECTURE.md "Folders").
import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { migrate, tidyFolders } from "../src/index";
import { rng } from "./gen";
import { loadOracle, type Oracle } from "./oracle";

const shipped = createRequire(import.meta.url)("../../../web/sync/merge.js") as { tidyFolders(f: unknown): unknown };
const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);

test("tidyFolders is the shipped one", () => {
  const r = rng(5), parts = ["A", "a", "B", "Café", "Cafe\u0301", ".x", "..", "", "x\u0001", "Ünï", "B 2"];
  const path = () => Array.from({ length: r.int(15) }, () => r.pick(parts)).join("/");
  for (let i = 0; i < 400; i++) {
    const f = { list: Array.from({ length: r.int(6) }, path), at: Object.fromEntries(Array.from({ length: r.int(5) }, (_, k) => [`p${k}`, r.chance(0.1) ? 7 : path()])) };
    expect(tidyFolders(f)).toEqual(shipped.tidyFolders(f));
  }
  for (const f of [null, {}, { list: null }, { at: { a: "X" } }]) expect(tidyFolders(f as never)).toEqual(shipped.tidyFolders(f));
});

test("an account's folders kept by an older app move to the pages, as in the shipped app", () => {
  const docs = [{ id: "a", kind: "plan", name: "P", text: "x - 5" }, { id: "b", kind: "project", name: "Q", text: "y - 2" }];
  for (const s of [
    { v: 4, current: "a", docs, settings: { folders: { list: ["Work", "Empty"], at: { a: "Work/Site", gone: "Old" } } } },
    { v: 4, current: "a", docs: [{ ...docs[0], dir: "Mine" }, docs[1]], folders: ["Mine"], unmade: ["Mine", 3], settings: { folders: { list: ["Theirs"], at: { a: "Theirs" } } } },
    { v: 4, current: "a", docs: [{ ...docs[0], dir: 7 }], folders: "x", settings: {} },
  ]) {
    const o = loadOracle(s, NOW), was = JSON.parse(JSON.stringify(o.T.state())); o.close();
    const mine = JSON.parse(JSON.stringify(migrate(s))), pick = (x: any) => [x.folders, x.unmade, x.settings.folders, x.docs.map((d: any) => d.dir)];
    expect(pick(mine)).toEqual(pick(was));
  }
});

// ─── The Mac app, with a pages folder ───
const md = (id: string, text: string) => `---\ntempo: 1\nid: ${id}\nkind: project\n---\n${text}\n`;
type Files = Record<string, string>;
const dirsOf = (files: Files, more: string[] = []) => [...new Set([...Object.keys(files).flatMap((f) => { const p = f.split("/").slice(0, -1); return p.map((_, i) => p.slice(0, i + 1).join("/")); }), ...more])].sort();
const found = (files: Files, empty: string[] = []) => { const dirs = dirsOf(files, empty); return { ok: true, error: "", folder: "/x", display: "x", files: Object.entries(files).map(([file, md]) => ({ file, md })), names: Object.keys(files), dirs, shown: dirs }; };
const state = (docs: object[], more = {}) => ({ v: 4, current: "a", docs, settings: {}, onDisk: true, unsynced: [], folders: null, unmade: [], ...more });
const doc = (id: string, file: string, text = "x - 1") => ({ id, kind: "project", name: "", text, progress: {}, dir: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "", file });
const open = (files: Files, empty: string[] = [], s: object = state(Object.keys(files).map((f, i) => doc("abcdef"[i]!, f)))) => { const o = loadOracle(s, NOW, found(files, empty)); save(o); return o; };
/** What the app saves now, as the shell gets it. */
function save(o: Oracle) { o.posted(); o.T.flush(); return o.posted().filter((m) => m.type === "save").pop() ?? null; }
const S = (o: Oracle) => JSON.parse(JSON.stringify(o.T.state()));
const places = (o: Oracle) => Object.fromEntries(S(o).docs.map((d: any) => [d.id, d.dir]));

test("launch: folders on disk become folders here, and nothing is written", () => {
  const files = { "One.md": md("a", "x - 1"), "Work/Site/Two.md": md("b", "x - 1"), "Work/Notes.md": "# Someone's notes\n\n- a\n" };
  const o = loadOracle(state([doc("a", "One.md")]), NOW, found(files, ["Empty"])), m = save(o);
  expect(S(o).folders).toEqual(["Empty", "Work", "Work/Site"]);
  expect(S(o).docs.map((d: any) => d.file).sort()).toEqual(Object.keys(files).sort());
  // A file Dynadoro didn't write, in a folder, is a page and stays as it is.
  expect((m?.pages ?? []).filter((p: any) => p.file.startsWith("Work"))).toEqual([]); expect(m?.dirs).toBeUndefined();
  o.close();
});
test("a new folder is made; a page moved into it takes its file along", () => {
  const o = open({ "One.md": md("a", "x - 1") });
  expect(o.T.addFolder("Clients / 2027: big")).toBe(S(o).folders[0]); expect(S(o).folders[0]).not.toContain("/");
  const dir = S(o).folders[0]; o.T.movePages(["a"], dir);
  const m = save(o)!; expect(m.dirs.make).toEqual([dir]); expect(m.pages[0]).toMatchObject({ id: "a", prev: "One.md", file: `${dir}/One.md` });
  o.disk({ ok: true, error: "", wrote: [{ id: "a", file: `${dir}/One.md` }], failed: [], dirs: [dir], shown: [dir] });
  expect(S(o)).toMatchObject({ unmade: [], unsynced: [], docs: [{ file: `${dir}/One.md`, dir }] });
  expect(save(o)?.pages).toBeUndefined(); o.close();
});
test("a folder renamed twice and then deleted, all before one save", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/Two.md": md("b", "x - 1") });
  expect(o.T.moveFolder("A", "B")).toBe("B"); expect(o.T.moveFolder("B", "C")).toBe("C"); o.T.deleteFolder("C");
  const m = save(o)!; expect(m.dirs).toEqual({ renames: [{ from: "A", to: "B" }, { from: "B", to: "C" }], make: [], drop: ["C"] });
  expect(m.removed).toEqual([{ id: "b", file: "A/Two.md" }]); expect(S(o).folders).toEqual([]); o.close();
});
test("a folder moved into a new one that's renamed before the first save: all of it ends up there", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/Two.md": md("b", "x - 1") });
  o.T.addFolder("New"); o.T.moveFolder("A", "New/A"); o.T.moveFolder("New", "Bar");
  const m = save(o)!; expect(m.dirs.renames).toEqual([{ from: "A", to: "New/A" }, { from: "New", to: "Bar" }]);
  expect(m.pages).toMatchObject([{ id: "b", prev: "A/Two.md", file: "Bar/A/Two.md" }]); expect(S(o).folders).toEqual(["Bar", "Bar/A"]); o.close();
});
test("a folder can't go inside itself or onto another", () => {
  const o = open({ "A/One.md": md("a", "x - 1"), "B/Two.md": md("b", "x - 1") });
  expect(o.T.moveFolder("A", "A/In")).toBeNull(); expect(o.T.moveFolder("A", "Nowhere/A")).toBeNull();
  expect(o.T.moveFolder("A", "b")).toBe("b 2"); expect(o.T.moveFolder("B", "b")).toBe("b"); expect(places(o)).toEqual({ a: "b 2", b: "b" }); o.close();
});
test("moved, renamed and removed in Finder", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/Two.md": md("b", "x - 1"), "Z/Three.md": md("c", "x - 1") });
  // Seen first as new files; the old ones are reported gone a moment later.
  o.disk({ ok: true, error: "", changed: [{ file: "Z/One.md", md: md("a", "x - 1") }, { file: "New name/Two.md", md: md("b", "x - 1") }], removed: [], names: ["Z/One.md", "New name/Two.md", "Z/Three.md"], dirs: ["New name", "Z"], shown: ["New name", "Z"] });
  o.disk({ ok: true, error: "", changed: [], removed: ["One.md", "A/Two.md"], names: ["Z/One.md", "New name/Two.md", "Z/Three.md"], dirs: ["New name", "Z"], shown: ["New name", "Z"] });
  expect(places(o)).toEqual({ a: "Z", b: "New name", c: "Z" }); expect(S(o).folders).toEqual(["New name", "Z"]); // keeps its place in the order
  const m = save(o); expect(m?.pages).toBeUndefined(); expect(m?.dirs).toBeUndefined();
  o.disk({ ok: true, error: "", changed: [], removed: ["New name/Two.md"], names: ["Z/One.md", "Z/Three.md"], dirs: ["Z"], shown: ["Z"] });
  expect(places(o)).toEqual({ a: "Z", c: "Z" }); expect(S(o).folders).toEqual(["Z"]); o.close();
});
test("moved in Finder while it's being typed in: the page follows its file and keeps the words", () => {
  const o = open({ "One.md": md("a", "x - 1") }); o.T.onDocText(o.T.state().docs[0], "x - 1\ny - 2"); save(o);
  o.disk({ ok: true, error: "", changed: [{ file: "A/One.md", md: md("a", "x - 1") }], removed: [], names: ["A/One.md"], dirs: ["A"], shown: ["A"] });
  o.disk({ ok: true, error: "", changed: [], removed: ["One.md"], names: ["A/One.md"], dirs: ["A"], shown: ["A"] });
  expect(S(o).docs).toMatchObject([{ id: "a", dir: "A", file: "A/One.md", text: "x - 1\ny - 2" }, { dir: "A", text: "x - 1" }]); o.close();
});
test("only the capitals of a folder changed in Finder: no page is lost", () => {
  const o = open({ "work/One.md": md("a", "x - 1") }), now = { names: ["Work/One.md"], dirs: ["Work"], shown: ["Work"] };
  o.disk({ ok: true, error: "", changed: [{ file: "Work/One.md", md: md("a", "x - 1") }], removed: [], ...now });
  o.disk({ ok: true, error: "", changed: [], removed: ["work/One.md"], ...now });
  expect(places(o)).toEqual({ a: "Work" }); expect(S(o).folders).toEqual(["Work"]); expect(save(o)?.dirs).toBeUndefined(); o.close();
});
test("a folder from another device is made here, and a folder of pictures never shows", () => {
  const o = open({ "One.md": md("a", "x - 1") }), h = o.T.syncHost;
  o.disk({ ok: true, error: "", changed: [], removed: [], names: ["One.md"], dirs: ["Pictures"], shown: [] }); expect(S(o).folders).toBeNull();
  const x = h.extras(); expect(x.settings.folders).toBeUndefined();
  h.apply({ pages: { a: h.page("a") }, order: ["a"], settings: { ...x.settings, folders: { list: ["Clients", "Clients/North"], at: { a: "Clients/North" } } }, run: { v: null } });
  const m = o.posted().filter((x) => x.type === "save").pop()!; expect(m.dirs.make).toEqual(["Clients", "Clients/North"]); expect(m.pages[0].file).toBe("Clients/North/One.md");
  expect(S(o).settings.folders).toBeUndefined(); expect(h.extras().settings.folders).toEqual({ list: ["Clients", "Clients/North"], at: { a: "Clients/North" } }); o.close();
});
test("the shell couldn't make a folder: it's tried again, and never dropped", () => {
  const o = open({ "One.md": md("a", "x - 1") }); o.T.addFolder("A"); expect(save(o)!.dirs.make).toEqual(["A"]);
  o.disk({ dirs: [], shown: [] }); expect(S(o).folders).toEqual(["A"]);
  o.T.addFolder("B"); expect(save(o)!.dirs.make).toEqual(["A", "B"]); o.close();
});
test("a folder deleted or renamed in Finder while the app was closed stays that way; one still to be made is made", () => {
  const was = state([doc("a", "One.md"), doc("b", "A/Two.md"), doc("c", "Z/Three.md")], { folders: ["Z", "A", "Gone", "New"], unmade: ["New"] });
  const o = loadOracle(was, NOW, found({ "One.md": md("a", "x - 1"), "B/Two.md": md("b", "x - 1") })), m = save(o);
  expect(S(o).folders).toEqual(["B", "New"]); expect(places(o)).toEqual({ a: "", b: "B" }); expect(m?.dirs).toMatchObject({ renames: [], make: ["New"], drop: [] }); o.close();
});
test("two Macs give a file without an id the same one, and different files different ones", () => {
  const files = { "A/Read.md": "- a\n", "B/Read.md": "- a\n" }, ids = () => { const o = loadOracle(state([doc("a", "One.md")]), NOW, found({ "One.md": md("a", "x - 1"), ...files })), r = Object.fromEntries(S(o).docs.map((d: any) => [d.file, d.id])); o.close(); return r; };
  const a = ids(); expect(ids()).toEqual(a); expect(a["A/Read.md"]).not.toBe(a["B/Read.md"]);
  const o = open({ "One.md": md("a", "x - 1") }); // the same when it turns up while running
  o.disk({ ok: true, error: "", changed: [{ file: "A/Read.md", md: "- a\n" }], removed: [], names: ["One.md", "A/Read.md"], dirs: ["A"], shown: ["A"] });
  expect(S(o).docs.find((d: any) => d.file === "A/Read.md").id).toBe(a["A/Read.md"]); o.close();
});
test("a page that only moved says so; one that changed too doesn't", () => {
  const o = open({ "A/One.md": md("a", "x - 1"), "A/Two.md": md("b", "x - 1") }); save(o);
  o.T.moveFolder("A", "B"); o.T.onDocText(o.T.state().docs[1], "x - 2");
  const m = save(o)!; expect(m.pages.map((p: any) => [p.id, !!p.moved])).toEqual([["a", true], ["b", false]]); o.close();
});
test("an edit from outside, heard just after a move made here, doesn't undo the move", () => {
  const o = open({ "One.md": md("a", "x - 1") }); o.T.addFolder("A"); save(o); o.T.movePages(["a"], "A");
  o.disk({ ok: true, error: "", changed: [{ file: "One.md", md: md("a", "x - 9") }], removed: [], names: ["One.md"], dirs: ["A"], shown: ["A"] });
  expect(places(o)).toEqual({ a: "A" }); expect(S(o).docs[0].text).toBe("x - 9"); o.close();
});
test("an id that isn't safe in HTML isn't taken", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/Two.md": md('"q\\"><img>"', "x - 1") }); expect(S(o).docs.every((d: any) => /^[\w-]+$/.test(d.id))).toBe(true); o.close();
});
test("a folder holding a file without an id, renamed in Finder: same page, and the old folder isn't made again", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/Read.md": "- a\n" }, [], state([doc("a", "One.md")])), id = S(o).docs[1].id, now = { names: ["One.md", "B/Read.md"], dirs: ["B"], shown: ["B"] };
  o.disk({ ok: true, error: "", changed: [{ file: "B/Read.md", md: "- a\n" }], removed: [], ...now });
  expect(save(o)?.dirs).toBeUndefined(); expect(S(o).folders).toEqual(["B"]); expect(places(o)).toEqual({ a: "", [id]: "B" }); const kept = S(o); o.close();
  // The same while the app is closed.
  const p = loadOracle(kept, NOW, found({ "One.md": md("a", "x - 1"), "C/Read.md": "- a\n" })); expect(save(p)?.dirs).toBeUndefined();
  expect(S(p).folders).toEqual(["C"]); expect(places(p)).toEqual({ a: "", [id]: "C" }); p.close();
});
test("a folder deleted in Finder while the app runs isn't made again", () => {
  const o = open({ "One.md": md("a", "x - 1"), "A/B/Two.md": md("b", "x - 1") }), now = { names: ["One.md"], dirs: [], shown: [] };
  o.disk({ ok: true, error: "", changed: [], removed: [], ...now }); expect(save(o)?.dirs).toBeUndefined();
  o.disk({ ok: true, error: "", changed: [], removed: ["A/B/Two.md"], ...now }); expect(save(o)?.dirs).toBeUndefined();
  expect(S(o).folders).toEqual([]); expect(places(o)).toEqual({ a: "" }); o.close();
});
