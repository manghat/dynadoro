// Changing a page's text, and what follows it around: progress, folds, zoom, the timer, linked lines and the "Plan for" lists.
// Ported from web/app.js.
import type { CommandResult, Doc, LineKey, PlanList } from "./types";
import type { Base, LiveRun, PLine, Task } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import { itemOf, type Outline } from "./outline";
import type { Parse } from "./parse";
import type { Rollup } from "./rollup";
import { UNIT, dedent, isQuestion, onSize } from "./text";
import { DEFAULT_SETTINGS, blankDoc } from "./state";
import { norm } from "./links";

type Pair = [oldLine: number, newLine: number];
export interface Planned { i: number; plan: Doc; line: PLine }

export type Pages = ReturnType<typeof makePages>;
export function makePages(c: Base & Parse & Rollup & Outline & Clock & Links) {
  const { parseLines, toggleChecks, linkedStep, docById, docName, isActive, projectTasks, linkTextFor, resolveLink } = c;
  // A step checked or unchecked in its project does the same to the plan lines that link it.
  function mirrorStepChecks(proj: Doc, A: PLine[], B: PLine[], pairs: Pair[]) {
    const changed = new Map<LineKey, boolean>(pairs.filter(([i, j]) => A[i]!.type === 'task' && B[j]!.type === 'task' && A[i]!.name === B[j]!.name && A[i]!.done !== B[j]!.done).map(([i, j]): [LineKey, boolean] => [A[i]!.key, B[j]!.done]));
    if (!changed.size) return;
    c.S.docs.forEach((plan) => {
      if (plan.kind !== 'plan' || !plan.text.includes('[[')) return;
      const fs = parseLines(plan.text, 'plan').filter((l) => {
        if (l.type !== 'task') return false;
        const t = linkedStep(plan, l.name);
        return !!t && t.doc === proj && changed.has(t.line.key) && l.done !== changed.get(t.line.key);
      }).map((l) => l.line);
      // One at a time: toggling a mix of checked and open lines would only check.
      fs.forEach((f) => { const m = toggleChecks(plan.text, 'plan', [f]); if (m) { plan.text = m.text; plan.updated = c.now(); } });
      if (fs.length && c.run && c.run!.docId === plan.id) c.runEdited();
    });
  }
  // Lines of a plan that were just checked or unchecked do the same to their steps.
  function mirrorChecks(planDoc: Doc, A: PLine[], B: PLine[], pairs: Pair[]) {
    pairs.forEach(([i, j]) => {
      const o = A[i]!, n = B[j]!;
      if (o.type !== 'task' || n.type !== 'task' || o.name !== n.name || o.done === n.done) return;
      const t = linkedStep(planDoc, n.name); if (!t || t.line.done === n.done) return;
      const m = toggleChecks(t.doc.text, 'project', [t.line.line]); if (!m) return;
      t.doc.text = m.text; t.doc.updated = c.now();
      if (c.run && c.run!.docId === t.doc.id) c.runEdited();
    });
  }
  // Which line of the old text is which line of the new one, by position around the edit.
  function lineUp(oldText: string, newText: string): Pair[] {
    const a = oldText.split('\n'), b = newText.split('\n'), pairs: Pair[] = [];
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    for (let i = 0; i < p; i++) pairs.push([i, i]);
    if (a.length === b.length) for (let i = p; i < a.length - s; i++) pairs.push([i, i]);
    for (let k = 0; k < s; k++) pairs.push([a.length - 1 - k, b.length - 1 - k]);
    return pairs;
  }
  const keysOf = (L: PLine[]) => new Set(L.filter((l) => l.type !== 'blank').map((l) => l.key));
  // The lines whose key changed, old and new. A key that still exists elsewhere is never moved.
  function rekeyed(A: PLine[], B: PLine[], pairs: Pair[]): [PLine, PLine][] {
    const oldKeys = keysOf(A), newKeys = keysOf(B);
    return pairs.map(([i, j]): [PLine, PLine] => [A[i]!, B[j]!]).filter(([o, n]) => o.type !== 'blank' && n.type !== 'blank' && o.key !== n.key && !newKeys.has(o.key) && !oldKeys.has(n.key));
  }
  // What the run remembers about a line it has been on: the time it took, the open "done?", and the ten more minutes
  // it was given. Without this, renaming a line that's asking drops the question.
  function carryAsked(r: LiveRun, o: PLine, n: PLine) {
    if (r.log && !r.log.some((x) => x.key === n.key)) r.log.forEach((x) => { if (x.key === o.key) x.key = n.key; });
    if (r.ask?.key === o.key) { r.ask.key = n.key; if (r.ask.title != null) r.ask.title = n.title; }
    if (r.more === o.key) r.more = n.key;
  }
  // An account's sync hands over whole pages and the run as the other device had them. An older copy of the app renames a line
  // without telling the question, so put that right while the old text is still known.
  function carrySynced(before: Map<string, string>) {
    const r = c.run, doc = r && docById(r.docId), was = doc && before.get(doc.id);
    if (!r || !doc || was == null || was === doc.text) return;
    rekeyed(parseLines(was, doc.kind), parseLines(doc.text, doc.kind), lineUp(was, doc.text)).forEach(([o, n]) => carryAsked(r, o, n));
  }
  // Keep logged pomodoros, folds, zoom and the running timer attached to lines when they're renamed or re-parented.
  // Lines are matched by position around the edit; a key that still exists elsewhere is never moved.
  // A structural edit that knows where every line went (a move) passes `known` pairs of [old line, new line].
  function zoomAfter(doc: Doc, text: string): string | null {
    if (!doc.zoom || text === doc.text) return doc.zoom || null;
    const A = parseLines(doc.text, doc.kind), B = parseLines(text, doc.kind), to = rekeyed(A, B, lineUp(doc.text, text)).find(([o]) => o.key === doc.zoom);
    return to ? to[1].key : keysOf(B).has(doc.zoom) ? doc.zoom : null;
  }
  function carryKeys(doc: Doc, oldText: string, newText: string, known?: Pair[]) {
    if (oldText === newText) return;
    const A = parseLines(oldText, doc.kind), B = parseLines(newText, doc.kind);
    const pairs = known || lineUp(oldText, newText);
    if (doc.kind === 'plan') mirrorChecks(doc, A, B, pairs); else mirrorStepChecks(doc, A, B, pairs);
    const r = c.run, mine = r && r.docId === doc.id ? r : null;
    doc.folded = doc.folded || {};
    rekeyed(A, B, pairs).forEach(([o, n]) => {
      if (doc.progress[o.key] && !doc.progress[n.key]) { doc.progress[n.key] = doc.progress[o.key]!; delete doc.progress[o.key]; }
      if (doc.took && doc.took[o.key] && !doc.took[n.key]) { doc.took[n.key] = doc.took[o.key]!; delete doc.took[o.key]; }
      if (doc.folded[o.key]) { doc.folded[n.key] = true; delete doc.folded[o.key]; }
      if (doc.zoom === o.key) doc.zoom = n.key;
      if (mine) {
        const r = mine;
        if (r.taskKey === o.key) { r.taskKey = n.key; r.title = n.title; r.note = n.note || ''; }
        if (r.lastKey === o.key) r.lastKey = n.key;
        if (r.curKey === o.key) r.curKey = n.key;
        if (r.subKey === o.key) r.subKey = n.key;
        if (r.scope === o.key) r.scope = n.key;
        if (r.items) r.items.forEach((it) => { if (it.key === o.key) it.key = n.key; });
        carryAsked(r, o, n);
      }
    });
    if (doc.zoom && !keysOf(B).has(doc.zoom)) doc.zoom = null;
  }
  // Renaming or re-parenting a line keeps its logged pomodoros, fold and zoom (carryKeys). A structural edit that knows
  // where every line went passes `pairs`.
  function onDocText(doc: Doc, text: string, pairs?: Pair[]) {
    carryKeys(doc, doc.text, text, pairs);
    doc.text = text; doc.updated = c.now();
    if (c.run && c.run.docId === doc.id) c.runEdited(doc);
  }

  // "+" next to a task's dots plans one more pomodoro: the number in the text goes up,
  // so the text stays the single source of truth.
  function bumpEstimate(docId: string, key: LineKey): boolean {
    const doc = docById(docId); if (!doc) return false;
    const task = projectTasks(doc).find((x) => x.key === key); if (!task) return false;
    const lines = doc.text.split('\n');
    // A line in minutes gets ten more minutes (as a plan's "+10 min"); a line in pomodoros keeps the unit it was written in.
    const mins = task.count == null, next = mins ? Math.max(task.mins, doc.progress[key] || 0) + 10 : Math.max(task.count!, doc.progress[key] || 0) + 1;
    lines[task.line] = onSize(lines[task.line]!, (s) => (mins ? s.replace(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT})?\\.?(\\s*)$`, 'iu'), `${Math.round(next)}m$2`)
      : s.replace(new RegExp(`(\\d+(?:\\.\\d+)?)(\\s*(?:${UNIT})?\\.?\\s*)$`, 'iu'), `${next}$2`)));
    const text = lines.join('\n');
    onDocText(doc, text);
    return true;
  }

  // ─── Plan for… (docs/PRODUCT.md, "Today draws from the projects") ───
  // A short list of plan pages (Today, Tomorrow, Someday to start; Settings → Writing). ⇧⌘T on a project step writes a
  // linked line at the end of one; on a plan line it moves the line there. The lists are ordinary plans, made on first
  // use. Nothing moves between them on its own.
  const planLists = (): PlanList[] => (Array.isArray(c.S.settings.planFor) ? c.S.settings.planFor : DEFAULT_SETTINGS.planFor);
  const listDoc = (x: PlanList): Doc | null => { const d = x.id ? docById(x.id) : null; return d && d.kind === 'plan' ? d : c.S.docs.find((p) => p.kind === 'plan' && norm(docName(p)) === norm(x.name)) || null; };
  const listName = (x: PlanList) => { const d = listDoc(x); return d ? docName(d) : x.name; };
  const stepId = (doc: Doc, key: LineKey) => `${doc.id}\u0000${key}`;
  // Every project step that has an unchecked line on one of the lists: step → { i: which list, plan, line (its parse) }.
  // The first list wins when a step is on several.
  function plannedSteps(): Map<string, Planned> {
    const out = new Map<string, Planned>();
    planLists().forEach((x, i) => {
      const plan = listDoc(x); if (!plan || !plan.text.includes('[[')) return;
      parseLines(plan.text, 'plan').forEach((l) => {
        if (l.type !== 'task' || l.done) return;
        const t = linkedStep(plan, l.name); if (!t) return;
        const id = stepId(t.doc, t.line.key); if (!out.has(id)) out.set(id, { i, plan, line: l });
      });
    });
    return out;
  }
  // At the end of the plan, above any questions and blank lines left at the foot.
  function addToPlan(plan: Doc, rows: string[]) {
    const lines = plan.text.split('\n');
    let at = lines.length;
    while (at > 0 && (!lines[at - 1]!.trim() || isQuestion(lines[at - 1]!.trim()))) at--;
    lines.splice(at, 0, ...rows);
    onDocText(plan, lines.join('\n'));
  }
  // Takes a line, and what's under it, out of a page; returns those lines, outdented to the top level.
  function takeLines(doc: Doc, l: PLine): string[] {
    const lines = doc.text.split('\n'), out = lines.splice(l.line, l.end - l.line + 1).map((r) => dedent(r, l.ind));
    onDocText(doc, lines.join('\n'));
    return out;
  }
  const runsNow = (doc: Doc, key: LineKey) => isActive(c.run) && c.run.docId === doc.id && c.run.curKey === key;
  const no = (note?: string): CommandResult => (note ? { ok: false, note } : { ok: false });
  // Send line `f` of a page to list `i`, or (i < 0, a project step) take it off the list it's on.
  function planFor(docId: string, f: number, i: number): CommandResult {
    const doc = docById(docId), L = doc && parseLines(doc.text, doc.kind), l = L && L[itemOf(L, f)]; if (!l || (l.type !== 'task' && l.type !== 'group')) return no();
    const step = doc.kind === 'project', now = step ? plannedSteps().get(stepId(doc, l.key)) : null, running = 'It’s running. Finish or end it first.';
    if (now && runsNow(now.plan, now.line.key)) return no(running);
    if (i < 0) { if (!now) return no(); takeLines(now.plan, now.line); return { ok: true, note: `Taken off ${docName(now.plan)}` }; }
    const x = planLists()[i]; if (!x) return no();
    if (step && (l.type !== 'task' || l.done)) return no();
    if (!step && runsNow(doc, l.key)) return no(running);
    let plan = listDoc(x);
    if (plan && (plan === doc || (now && now.plan === plan))) return no(`Already on ${docName(plan)}`);
    let link = '';
    if (step && !now) {
      // Named by page and line, so it finds the step from any plan.
      link = linkTextFor(doc, l, null);
      const found = !/[[\]]/.test(link) ? resolveLink(link, plan) : null;
      if (!found || found.doc !== doc || !found.line || found.line.key !== l.key) return no('That name can’t be linked. Take the brackets or ›  out of it.');
    }
    const made = !plan;
    if (!plan) { plan = blankDoc(c, 'plan', x.name, ''); c.S.docs.push(plan); }
    const to = plan;
    if (made || x.id !== to.id) c.S.settings.planFor = planLists().map((y, j) => (j === i ? { ...y, name: docName(to), id: to.id } : { ...y }));
    let rows: string[];
    if (!step) rows = takeLines(doc, l);
    else if (now) rows = takeLines(now.plan, now.line); // already planned elsewhere: the line moves, size and all
    else {
      const t = l as Task, left = Math.max(1, Math.round((t.count != null ? t.count : t.mins) - (doc.progress[l.key] || 0)));
      rows = [`[[${link}]] - ${left}${t.count != null ? 'p' : 'm'}`];
    }
    addToPlan(to, rows);
    return { ok: true, note: `${now || !step ? 'Moved' : 'Added'} to ${docName(to)}`, docId: to.id };
  }
  // A plan that's finished with: nothing open, untouched for a week. Someday never is. The same as planRests in web/app.js.
  const isSomeday = (d: Doc) => norm(docName(d)) === 'someday';
  // Open: any unchecked line with nothing under it, timed or not (a packing list), that isn't a break or under a checked one.
  const planOpen = (d: Doc) => { const L = parseLines(d.text, 'plan'), shut = (l: PLine): boolean => !!l.done || (l.parent >= 0 && shut(L[l.parent]!)); return L.some((l) => /^(task|group|note)$/.test(l.type) && !l.kids && !l.isBreak && !shut(l)); };
  const rests = (d: Doc) => !isSomeday(d) && c.now() - Math.max(d.updated || d.created || c.now(), planLists().find((x) => x.kept && listDoc(x) === d)?.kept ?? 0) >= 7 * 864e5 && !planOpen(d) && !(isActive(c.run) && c.run.docId === d.id);
  /** What "Plan for" offers for a line: the lists, and (list -1) taking a step off the one it's on. */
  function lists(docId: string, line: number): { list: number; name: string; on: boolean }[] {
    const doc = docById(docId), L = doc && parseLines(doc.text, doc.kind), l = L && L[itemOf(L, line)];
    if (!l || l.done || (l.type !== 'task' && !(doc.kind === 'plan' && l.type === 'group'))) return [];
    const now = doc.kind === 'project' ? plannedSteps().get(stepId(doc, l.key)) : null;
    const out = planLists().flatMap((x, i) => { const d = listDoc(x); return d === doc || (i && d && rests(d)) ? [] : [{ list: i, name: listName(x), on: !!now && now.i === i }]; });
    if (now) out.push({ list: -1, name: `Take off ${docName(now.plan)}`, on: false });
    return out;
  }
  return { carryKeys, zoomAfter, carrySynced, lineUp, keysOf, onDocText, bumpEstimate, planLists, listDoc, listName, runsNow, plannedSteps, stepId, planFor, isSomeday, rests, lists };
}
