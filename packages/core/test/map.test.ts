// The map's numbers, words and planning against the shipped app's own, on the same made-up pages.
import { expect, test } from "vitest";
import { assemble, coreOf } from "../src/index";
import type { Core } from "../src/index";
import { fmtDur } from "../src/text";
import { pageText, rng } from "./gen";
import { loadOracle, type Oracle } from "./oracle";

const NOW = Date.UTC(2027, 0, 1, 9, 0, 0), DAY = 864e5;
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const words = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const text = (el: Element | null | undefined) => words(el?.textContent);

function theirs({ doc, T }: Oracle) {
  T.setMap(false); T.setMap(true);
  const rows = [...doc.querySelectorAll("#sideTree .sr.page")].map((r) => ({
    id: (r as HTMLElement).dataset.n, next: text(r.querySelector(".c2")), list: text(r.querySelector(".c3")), touched: text(r.querySelector(".c4")), old: !!r.querySelector(".c4.old"),
    bar: Math.round(parseFloat((r.querySelector(".bar i") as HTMLElement).style.width)), planned: Math.round(parseFloat((r.querySelector(".bar b") as HTMLElement).style.width)),
  }));
  const days = [...doc.querySelectorAll("#mapDays .day")].map((d) => ({ name: text(d.querySelector("header > :first-child")), mins: text(d.querySelector("header span")).split(",")[0], rows: [...d.querySelectorAll(".dl")].map((l) => ({ line: +(l as HTMLElement).dataset.dl!.split(":").pop()!, title: words(l.querySelector(".tt")!.firstChild?.nodeName === "SMALL" ? "" : l.querySelector(".tt")!.firstChild?.textContent), from: text(l.querySelector("small")), size: text(l.querySelector(".num")), step: !!l.querySelector(".off") })) }));
  return { head: text(doc.querySelector("#mapTop h1")), sub: text(doc.querySelector("#mapTop p")), rows, days };
}
function ours(c: Core) {
  const m = c.side.map(), many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`, first = m.days[0]?.name ?? "", ids: string[] = [];
  (function go(dir: string) { for (const n of c.side.children(dir)) { if (n.path) { if (!c.side.isShut(n.path)) go(n.path); } else if (n.doc!.kind === "project") ids.push(n.id); } })("");
  return {
    head: m.left ? `${many(m.left, "pomodoro")} left in ${many(m.open, "project")}` : "Nothing left to do",
    sub: words(`${m.left ? `${fmtDur(m.focus)} of focus. ` : ""}${m.planned ? `${many(m.planned, "pomodoro")} planned for ${first}.` : first ? `Nothing is planned for ${first} yet.` : ""}`),
    rows: ids.map((id) => { const p = m.projects.get(id)!; return { id, next: words(p.steps[0] ? `${p.steps[0].title}${p.steps.length > 1 ? `+${p.steps.length - 1}` : ""}` : p.sized ? "Done" : "Nothing written yet"), list: words(p.list), touched: p.touched, old: p.old, bar: Math.round(p.bar), planned: Math.round(p.planned) }; }),
    days: m.days.map((d) => ({ name: words(d.name), mins: d.mins ? fmtDur(d.mins) : "", rows: d.rows.map((r) => ({ line: r.line, title: words(r.title), from: words(r.from), size: r.mins ? fmtDur(r.mins) : "", step: !!r.step })) })),
  };
}

test("the map says what the Mac app's says, through random planning and undoing", () => {
  const seen = { planned: 0, undone: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed), folders = ["Work", "Work/Site", "Home"], lists = ["Today", "Tomorrow", "Someday"];
    const docs = [...lists.filter(() => r.chance(0.7)).map((name) => ({ id: name, kind: "plan", name, text: r.pick(["", "Email - 20\nbreak - 5", "Trip\n  Pack - 30\n✓ Call - 10"]), progress: {}, dir: "", updated: NOW, created: NOW })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, kind: "project", name: `Page ${i}`, text: r.chance(0.5) ? pageText(r, 6) : "First #now - 2\nBranch\n  Second - 30m\n  Third - 1", progress: {}, dir: r.pick(["", ...folders]), updated: NOW - r.pick([0, 1, 5, 14, 40, 90]) * DAY, created: NOW - 100 * DAY }))];
    const s = { v: 4, current: "p0", docs, folders, settings: { planFor: lists.map((name) => ({ name })), planForDates: true, ...(r.chance(0.3) ? { aside: ["Home"] } : {}) } };
    let n = 0; const o = loadOracle(copy(s), NOW), c = coreOf(assemble(copy(s), { now: () => NOW, uid: () => `new${n++}` })), T = o.T, done: string[] = [];
    const same = () => { expect(ours(c), `seed ${seed}\n${done.join("\n")}`).toEqual(theirs(o)); expect(c.state.docs.map((d) => [d.name, d.text])).toEqual(copy(T.state().docs.map((d: any) => [d.name, d.text]))); };
    same();
    for (let k = 0; k < 6; k++) {
      const ids = [...new Set([`p${r.int(5)}`, `p${r.int(5)}`])], list = r.int(3);
      if (r.chance(0.3)) { done.push("undo"); T.sideUndo(); if (c.dispatch({ do: "sideUndo" }).ok) seen.undone++; }
      else { done.push(`next of ${ids} to ${list}`); T.planNext(ids.map((id) => T.node(id)), list); if (c.dispatch({ do: "planNext", docs: ids, list }).ok) seen.planned++; }
      same();
    }
    o.close();
  }
  expect(seen.planned).toBeGreaterThan(60); expect(seen.undone).toBeGreaterThan(20);
}, 90_000);

const open = (today = "") => coreOf(assemble({ v: 4, current: "a", folders: null, settings: { planFor: [{ name: "Today" }, { name: "Someday" }], planForDates: true }, docs: [{ id: "t", kind: "plan", name: "Today", text: today }, { id: "a", kind: "project", name: "Site", text: "Draft - 2\nBuild - 3" }, { id: "b", kind: "project", name: "Empty", text: "" }].map((d) => ({ progress: {}, dir: "", updated: NOW, created: NOW, ...d })) }, { now: () => NOW }));
test("the next step that isn't planned goes on a list, and one undo takes it off", () => {
  const c = open("Email - 20"), today = () => c.doc("t")!.text;
  expect(c.dispatch({ do: "planNext", docs: ["a", "b"], list: 0 })).toMatchObject({ ok: true, note: "Added Draft to Today" }); const one = today(); expect(one).toContain("Draft");
  expect(c.dispatch({ do: "planNext", docs: ["a"], list: 1 })).toMatchObject({ ok: true, note: "Added Build to Someday" });
  expect(c.dispatch({ do: "planNext", docs: ["a"], list: 0 })).toEqual({ ok: false, note: "Every step there is planned already." }); expect(c.dispatch({ do: "planNext", docs: ["b"], list: 0 })).toEqual({ ok: false, note: "Nothing is open there." });
  c.dispatch({ do: "sideUndo" }); expect(c.state.docs.find((d) => d.name === "Someday")!.text).toBe(""); expect(today()).toBe(one); c.dispatch({ do: "sideUndo" }); expect(today()).toBe("Email - 20");
});
test("a list that changed since keeps what you wrote when you undo", () => {
  const c = open(); c.dispatch({ do: "planNext", docs: ["a"], list: 0 }); c.dispatch({ do: "text", docId: "t", text: `${c.doc("t")!.text}\nMine - 5` }); const now = c.doc("t")!.text;
  expect(c.dispatch({ do: "sideUndo" })).toEqual({ ok: false, note: "That list has changed since, so it stays as it is." }); expect(c.doc("t")!.text).toBe(now);
});
test("a step moves between lists and comes off, undone one at a time", () => {
  const c = open(); c.dispatch({ do: "planStep", docId: "a", line: 1, list: 0 }); expect(c.side.map().days[0]!.rows[0]).toMatchObject({ title: "Build", from: "Site", step: { docId: "a", line: 1 } });
  c.dispatch({ do: "planStep", docId: "a", line: 1, list: 1 }); expect(c.side.map().days.map((d) => d.rows.length)).toEqual([0, 1]);
  c.dispatch({ do: "planStep", docId: "a", line: 1, list: -1 }); expect(c.side.map().days.map((d) => d.rows.length)).toEqual([0, 0]);
  c.dispatch({ do: "sideUndo" }); expect(c.side.map().days.map((d) => d.rows.length)).toEqual([0, 1]); c.dispatch({ do: "sideUndo" }); expect(c.side.map().days.map((d) => d.rows.length)).toEqual([1, 0]);
});
