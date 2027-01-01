// The sidebar's rules against the shipped app's own: the same random moves, renames, deletes and undos on both.
import { expect, test } from "vitest";
import { assemble, coreOf } from "../src/index";
import type { Core } from "../src/index";
import { pageText, rng, type Rand } from "./gen";
import { loadOracle, type Oracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 1, 9, 0, 0);
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
function both(r: Rand): { o: Oracle; c: Core } {
  const names = ["Work", "Home", "Café", "work things"], folders: string[] = [];
  for (let i = r.int(5); i > 0; i--) { const up = folders.length && r.chance(0.5) ? `${r.pick(folders)}/` : ""; const p = `${up}${r.pick(names)}`; if (!folders.some((x) => x.toLowerCase() === p.toLowerCase())) folders.push(p); }
  const docs = Array.from({ length: 3 + r.int(6) }, (_, i) => ({ id: `p${i}`, kind: r.chance(0.3) ? "plan" : "project", name: r.chance(0.1) ? "" : `Page ${i}`, text: pageText(r, 5), progress: {}, dir: folders.length && r.chance(0.6) ? r.pick(folders) : "" }));
  const s = { v: 4, current: "p0", docs, folders: folders.length ? folders : null, settings: {} };
  let n = 0;
  return { o: loadOracle(copy(s), NOW), c: coreOf(assemble(copy(s), { now: () => NOW, uid: () => `new${n++}` })) };
}
const look = (s: any) => copy({ folders: s.folders, docs: s.docs.map((d: any) => [d.name, d.dir, d.text]), current: s.docs.findIndex((d: any) => d.id === s.current), aside: s.settings.aside, shut: s.side?.shut ?? [] });
const rowsOf = (c: Core) => [...c.state.docs.map((d) => d.id), ...(c.state.folders ?? []).map((p) => `f/${p}`)];

test("random moves, renames, deletes and undos end up the same as in the Mac app", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed), { o, c } = both(r), T = o.T, done: string[] = [];
    const node = (id: string | null | undefined) => (id ? T.node(id) : null);
    for (let k = 0; k < 14; k++) {
      const rows = rowsOf(c), what = r.int(7), id = r.pick(rows), folders = c.state.folders ?? [], dir = folders.length && r.chance(0.8) ? r.pick(folders) : "";
      // Pages made here and there have ids of their own, so they're named by where they are.
      const same = (x: string) => (x.startsWith("f/") ? x : T.state().docs[c.state.docs.findIndex((d) => d.id === x)].id);
      if (what <= 2) {
        const many = [...new Set([id, ...(r.chance(0.3) ? [r.pick(rows)] : [])])], inDir = c.side.children(dir), after = r.chance(0.3) ? null : r.chance(0.3) ? undefined : inDir.length ? r.pick(inDir).id : undefined;
        const outer = many.filter((x) => !many.some((f) => f !== x && f.startsWith("f/") && (x.startsWith(`${f}/`) || (!x.startsWith("f/") && `${c.doc(x)!.dir}/`.startsWith(`${f.slice(2)}/`)))));
        if (after && many.includes(after)) continue;
        done.push(`place ${many} in "${dir}" after ${after}`);
        T.moveNodes(outer.map((x) => node(same(x))), dir, after === undefined ? "end" : node(after && same(after)), true); c.dispatch({ do: "place", rows: many, dir, after });
      } else if (what === 3) { done.push(`folder in "${dir}"`); T.addFolder("A: new/one", dir); c.dispatch({ do: "newFolder", name: "A: new/one", dir }); }
      else if (what === 4 && id.startsWith("f/")) {
        const name = r.pick(["Jobs", "WORK", "x/y", ".z"]); done.push(`rename ${id} ${name}`);
        T.editRow(node(id)); const i = o.doc.querySelector("#sideTree .edit") as HTMLInputElement; i.value = name; i.dispatchEvent(new (o.doc.defaultView as any).KeyboardEvent("keydown", { key: "Enter", bubbles: true })); c.dispatch({ do: "renameFolder", path: id.slice(2), name });
      } else if (what === 5 && !id.startsWith("f/") && c.state.docs.length > 2 && id !== c.state.current) { done.push(`delete ${id}`); T.removeNodes([node(same(id))]); c.dispatch({ do: "removeRows", rows: [id] }); }
      else if (what === 5 && id.startsWith("f/")) { done.push(`aside ${id}`); T.setAside(id.slice(2), true); c.dispatch({ do: "aside", path: id.slice(2), on: true }); }
      else if (what === 6) { done.push("undo"); T.sideUndo(); c.dispatch({ do: "sideUndo" }); }
      expect(look(c.state), `seed ${seed}\n${done.join("\n")}`).toEqual(look(T.state()));
    }
    o.close();
  }
}, 60_000); // sixty pages of the real app: slow on a busy computer, and not about speed

const open = (more = {}) => coreOf(assemble({ v: 4, current: "a", settings: {}, folders: ["Work", "Work/Site"], docs: [["t", "plan", ""], ["a", "project", ""], ["w", "project", "Work"], ["s", "project", "Work/Site"]].map(([id, kind, dir]) => ({ id, kind, name: id, text: "x - 2", progress: {}, dir })), ...more }, { now: () => NOW }));
const fact = (c: Core, id: string) => c.side.facts()(c.side.node(id)!);
test("a folder adds up its projects, without what's set aside", () => {
  const c = open(); expect(fact(c, "f/Work")).toMatchObject({ left: 4, projects: 2, done: false }); expect(fact(c, "t").mins).toBe(2);
  c.dispatch({ do: "aside", path: "Work/Site", on: true }); expect(fact(c, "f/Work").left).toBe(2); expect(fact(c, "s").aside).toBe(true); expect(fact(c, "f/Work/Site").left).toBe(2);
  c.dispatch({ do: "renameFolder", path: "Work", name: "Jobs" }); expect(c.side.asides()).toEqual(["Jobs/Site"]);
});
test("pins are projects; a plan pinned before is kept, and a deleted page isn't one", () => {
  const c = open(); expect(c.side.pins()).toEqual([]); c.state.settings.pins = ["t", "a"]; expect(c.side.pins()).toEqual(["a"]); c.dispatch({ do: "pins", docs: ["w", "a", "w"] }); expect(c.side.pins()).toEqual(["w", "a"]); expect(c.state.settings.pins).toEqual(["t", "w", "a"]);
  c.dispatch({ do: "removeRows", rows: ["w"] }); expect(c.side.pins()).toEqual(["a"]); c.dispatch({ do: "sideUndo" }); expect(c.side.pins()).toEqual(["w", "a"]);
});
test("deleting a folder takes its pages; undo brings them, the run and your place back, and keeps what came since", () => {
  const c = open({ current: "s" }); c.dispatch({ do: "start", docId: "s" }); expect(c.run()?.docId).toBe("s");
  expect(c.dispatch({ do: "removeRows", rows: ["f/Work", "w"], next: "a" })).toMatchObject({ ok: true, docId: "a", note: "Deleted Work and its 2 pages" }); expect(c.run()).toBeNull(); expect(c.state.folders).toEqual([]);
  c.dispatch({ do: "newFolder", name: "New" }); c.dispatch({ do: "text", docId: "a", text: "changed" }); c.dispatch({ do: "sideUndo" });
  expect(c.state.folders).toEqual(["Work", "Work/Site", "New"]); expect(c.state.docs.map((d) => [d.id, d.dir])).toEqual([["t", ""], ["a", ""], ["w", "Work"], ["s", "Work/Site"]]);
  expect(c.state.current).toBe("s"); expect(c.run()?.docId).toBe("s"); expect(c.doc("a")!.text).toBe("changed");
});
test("every page deleted leaves one blank plan", () => { const c = open(); c.dispatch({ do: "removeRows", rows: ["t", "a", "f/Work"] }); expect(c.state.docs).toHaveLength(1); expect(c.state.docs[0]).toMatchObject({ kind: "plan", name: "Today", text: "" }); });
test("a new page goes where it's told, making folders on the way and unfolding them", () => {
  const c = open(); c.dispatch({ do: "shut", paths: ["Work"], on: true }); expect(c.side.isShut("Work")).toBe(true);
  const r = c.dispatch({ do: "newDoc", kind: "project", name: "Mailer", make: ["work", "North/wind"] }); expect(c.doc(r.docId!)!.dir).toBe("Work/North-wind"); expect(c.side.isShut("Work")).toBe(false);
  expect(c.doc(c.dispatch({ do: "newDoc", kind: "plan", dir: "Gone" }).docId!)!.dir).toBe("");
});

test("which plans are at the top, what rests, keeping and putting away: the same as in the Mac app", () => {
  const DAY = 864e5, seen = { top: 0, rest: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed), names = ["Today", "Someday", "Trip", "Errands", "Party"];
    const docs = [{ id: "a", kind: "project", name: "Alpha", text: "x - 2", progress: {}, dir: "", updated: NOW }, ...names.filter(() => r.chance(0.8)).map((name) => ({ id: name, kind: "plan", name, text: r.pick(["", "x - 20", "\u2713 x - 20", "a note", "\u2713 a note", "Trip\n  \u2713 x - 20", "\u2713 x - 20\nbreak - 5", "\u2713 Trip\n  x - 20"]), progress: {}, dir: "", updated: NOW - r.pick([0, 6, 7, 30]) * DAY }))];
    const planFor = names.filter(() => r.chance(0.7)).map((name) => (r.chance(0.5) && docs.some((d) => d.id === name) ? { name, id: name } : { name })), s = { v: 4, current: "a", docs, folders: null, settings: { planFor, planForDates: true } };
    const o = loadOracle(copy(s), NOW), c = coreOf(assemble(copy(s), { now: () => NOW })), T = o.T;
    const same = (what: string) => {
      const mac = T.planShelf(), web = c.side.plans(); expect({ top: web.top.map((d) => d.id), rest: web.rest.map((d) => d.id) }, `seed ${seed} ${what}`).toEqual({ top: mac.top.map((d: any) => d.id), rest: mac.rest.map((d: any) => d.id) });
      expect(copy(c.state.settings.planFor), `seed ${seed} ${what}`).toEqual(copy(T.state().settings.planFor)); seen.top += web.top.length; seen.rest += web.rest.length;
    };
    same("to begin with");
    for (let k = 0; k < 6; k++) {
      const plans = c.state.docs.filter((d) => d.kind === "plan"); if (!plans.length) break; const id = r.pick(plans).id, what = r.int(5);
      if (what < 2) { T.keepPlan(T.node(id).doc, !what); c.dispatch({ do: "keepPlan", docId: id, on: !what }); } else if (what === 2) { T.removeNodes([T.node(id)]); c.dispatch({ do: "removeRows", rows: [id] }); } else if (what === 3) { T.sideUndo(); c.dispatch({ do: "sideUndo" }); }
      else { const name = r.pick(["Someday", "Picnic"]); if (c.state.docs.some((d) => d.name === name)) continue; T.newPlan(name); const made = T.curDoc(); const mine = c.dispatch({ do: "newDoc", kind: "plan", name, text: "" }).docId!; c.replace((s) => { const d = s.docs.find((d) => d.id === mine)!; d.id = made.id; d.updated = made.updated; d.created = made.created; s.current = made.id; }); c.dispatch({ do: "listPlan", docId: made.id }); }
      same(`${["keep", "put away", "delete", "undo", "new"][what]} ${id}`);
    }
    o.close();
  }
  expect(seen.top).toBeGreaterThan(50); expect(seen.rest).toBeGreaterThan(50);
}, 60_000);
test("a plan kept at the top is there on your other device too, which only has the lists", () => {
  const today = () => ({ id: "t", kind: "plan", name: "Today", text: "", progress: {}, dir: "", updated: NOW }), trip = () => ({ id: "p", kind: "plan", name: "Trip", text: "\u2713 x - 5", progress: {}, dir: "", updated: NOW - 30 * 864e5 });
  const a = open({ docs: [today(), trip()], settings: { planFor: [{ name: "Today" }, { name: "Trip", id: "p" }], planForDates: true } }); expect(a.side.plans().top.map((d) => d.id)).toEqual(["t"]);
  a.dispatch({ do: "keepPlan", docId: "p", on: true }); const planFor = copy(a.state.settings.planFor);
  const b = open({ docs: [today(), trip()], settings: { planFor, planForDates: true } }); expect(b.side.plans().top.map((d) => d.id)).toEqual(["t", "p"]);
});
test("a plan that rests isn't offered by Plan for; deleting one from its own page takes it off the lists, and undo puts it back", () => {
  const plan = (id: string, name: string, text: string, days: number) => ({ id, kind: "plan", name, text, progress: {}, dir: "", updated: NOW - days * 864e5 });
  const c = open({ docs: [plan("t", "Today", "", 0), plan("p", "Trip", "x - 5", 0), plan("q", "Party", "", 9), { id: "a", kind: "project", name: "a", text: "x - 2", progress: {}, dir: "" }], settings: { planFor: [{ name: "Today" }, { name: "Trip", id: "p" }, { name: "Party", id: "q" }], planForDates: true } });
  expect(c.lists("a", 0).map((l) => l.name)).toEqual(["Today", "Trip"]); expect(c.side.plans().rest.map((d) => d.id)).toEqual(["q"]);
  c.dispatch({ do: "delete", docId: "p" }); expect(c.state.settings.planFor.map((x) => x.name)).toEqual(["Today", "Party"]); c.dispatch({ do: "undelete" }); expect(c.state.settings.planFor.map((x) => x.name)).toEqual(["Today", "Trip", "Party"]);
});
