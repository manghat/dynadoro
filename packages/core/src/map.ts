// The map: every project at once, with its next step and which list it's on, beside the lists. The same rules as the map in
// web/app.js ("The map", docs/PRODUCT.md); test/map.test.ts holds the two together. It draws nothing and keeps nothing.
import type { Doc, MapDay, MapProject, MapView } from "./types";
import type { Base, Task } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import type { Side } from "./side";
import { TAG_RE, fmtDur, plainText } from "./text";

/** Days untouched before a project has gone quiet. */
const QUIET = 14;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ago = (n: number) => (n < 1 ? "today" : n === 1 ? "yesterday" : n < QUIET ? `${n} days` : n < 60 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`);
const nameOf = (l: { title: string }) => plainText(l.title).replace(TAG_RE, "$1").trim();
const pathOf = (l: { path?: string[] }) => (l.path ?? []).map(plainText).join(" › ");

export function makeMap(c: Base & Parse & Rollup & Clock & Plan & Links & Pages & Side & { docById(id: string): Doc | undefined }) {
  const { parseLines, docById } = c;
  const openSteps = (d: Doc) => parseLines(d.text, "project").filter((l): l is Task => l.type === "task" && c.isOpen(d, l as Task));

  /** Anything that only writes on the lists is undone as one step, as long as they haven't changed since. */
  function planOp(fn: () => void): boolean {
    const plans = () => c.S.docs.filter((d) => d.kind === "plan"), was = new Map(plans().map((d) => [d.id, d.text])); fn();
    const changed = plans().filter((d) => d.text !== (was.get(d.id) ?? "")).map((d) => ({ id: d.id, was: was.get(d.id) ?? "", now: d.text })); if (!changed.length) return false;
    c.undoable(() => {
      if (changed.some((x) => docById(x.id)?.text !== x.now)) return "That list has changed since, so it stays as it is.";
      const key = c.run?.curKey;
      if (key != null && changed.some((x) => c.runsNow(docById(x.id)!, key) && !parseLines(x.was, "plan").some((l) => l.key === key))) return "It’s running. Finish or end it first.";
      changed.forEach((x) => c.onDocText(docById(x.id)!, x.was)); return null;
    });
    return true;
  }
  /** The first open step of each project that isn't on a list yet, to one of the lists. */
  function planNext(ids: string[], list: number): { ok: boolean; note?: string } {
    const ds = ids.map(docById).filter((d): d is Doc => d?.kind === "project"), to = c.planLists()[list], did: string[] = []; if (!ds.length || !to) return { ok: false };
    const free = (d: Doc) => { const on = c.plannedSteps(); return openSteps(d).find((l) => !on.has(c.stepId(d, l.key))); };
    let why: string | undefined;
    planOp(() => ds.forEach((d) => { const l = free(d); if (!l) return; const r = c.planFor(d.id, l.line, list); if (r.ok) did.push(nameOf(l)); else why = r.note; }));
    if (did.length) return { ok: true, note: `Added ${did.length === 1 ? did[0] : plural(did.length, "step")} to ${c.listName(c.planLists()[list]!)}` };
    return { ok: false, note: why ?? (ds.some((d) => openSteps(d).length) ? "Every step there is planned already." : "Nothing is open there.") };
  }
  /** One step, or a line of a list, to a list; -1 takes a step off the one it's on. */
  function planStep(docId: string, line: number, list: number): { ok: boolean; note?: string } {
    let r: { ok: boolean; note?: string } = { ok: false }; planOp(() => { r = c.planFor(docId, line, list); }); return r;
  }

  function map(root = ""): MapView {
    const on = c.plannedSteps(), lists = c.planLists(), listed = new Map<string, { i: number; mins: number }>(), pomos = (m: number) => Math.ceil(m / c.S.settings.pomo - 1e-6);
    on.forEach((p, k) => { const id = k.split("\u0000")[0]!, o = listed.get(id) ?? { i: 99, mins: 0 }; o.i = Math.min(o.i, p.i); if (p.i < 1) o.mins += p.line.focus || p.line.mins || 0; listed.set(id, o); });
    const inside = (dir: string, path: string) => !path || `${dir}/`.startsWith(`${path}/`), all = c.S.docs.filter((d) => d.kind === "project"), stats = new Map(all.map((d) => [d.id, c.projectStats(d)])), leftOf = (d: Doc) => stats.get(d.id)!.fleft || 0;
    const mine = all.filter((d) => inside(d.dir || "", root) && !c.isAside(d.dir || "", root)), most = Math.max(1, ...mine.map(leftOf)), open = mine.filter((d) => leftOf(d) > 0);
    const quiet = (d: Doc) => Math.floor((c.now() - (d.updated || d.created || c.now())) / 864e5), listAt = (i: number | undefined) => (i != null && lists[i] ? c.listName(lists[i]) : "");
    const src = new Map<string, string>(); on.forEach((p, k) => src.set(`${p.plan.id}:${p.line.line}`, k));

    const projects = new Map<string, MapProject>(all.map((d) => {
      const left = leftOf(d), p = listed.get(d.id), days = quiet(d);
      return [d.id, {
        list: listAt(p?.i), touched: ago(days), old: days >= QUIET && !c.isAside(d.dir || "") && left > 0, sized: !!stats.get(d.id)!.f,
        bar: left ? Math.max(3, Math.min(100, (100 * left) / most)) : 0, planned: p && left ? Math.min(100, (100 * p.mins) / left) : 0,
        steps: openSteps(d).map((l) => { const n = Math.max(0, (l.count != null ? l.count : l.mins) - (d.progress[l.key] || 0)); return { line: l.line, title: nameOf(l), path: pathOf(l), list: listAt(on.get(c.stepId(d, l.key))?.i), left: l.count != null ? String(Math.ceil(n)) : fmtDur(n) }; }),
      }];
    }));
    const days = lists.map((x, i): MapDay => {
      const d = c.listDoc(x), P = d && c.planSchedule(d), mins = !d ? 0 : P!.live ? Math.max(0, Math.round((P!.endT - c.now()) / 60000)) : c.planSnapshot(d, null).reduce((a, y) => a + y.mins, 0);
      const rows = (d ? parseLines(d.text, "plan") : []).filter((l): l is Task => l.type === "task" && !l.done).map((l) => {
        const t = src.has(`${d!.id}:${l.line}`) ? c.linkedStep(d!, l.name) : null;
        return { line: l.line, title: nameOf(t ? t.line : l), from: t ? c.docName(t.doc) : pathOf(l), mins: l.mins || 0, isBreak: !!l.isBreak, live: c.runsNow(d!, l.key), ...(t ? { step: { docId: t.doc.id, line: t.line.line } } : {}) };
      });
      return { name: c.listName(x), ...(d ? { docId: d.id } : {}), mins, doneBy: mins && !i ? c.fmtTime(c.now() + mins * 60000) : "", rows };
    });
    const only = (show: "free" | "quiet") => new Set(open.filter((d) => (show === "free" ? !listed.has(d.id) : quiet(d) >= QUIET)).map((d) => d.id));
    const focus = mine.reduce((a, d) => a + leftOf(d), 0);
    return { left: pomos(focus), focus, open: open.length, planned: pomos(mine.reduce((a, d) => a + (listed.get(d.id)?.mins ?? 0), 0)), projects, days, only };
  }
  return { map, planNext, planStep };
}
