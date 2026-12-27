// What parents add up to (docs/OUTLINE.md, "Roll-up, case by case") and what's left of a project. Ported from "Roll-up" in web/app.js.
import type { Base, PLine, RollNode, Task } from "./ctx";
import type { Doc, Kind, LineKey } from "./types";
import type { Parse } from "./parse";
import { defaultUnit, fmtDur, plural } from "./text";

const blankNode = (): RollNode => ({ size: 0, kids: 0, budget: 0, gap: 0, over: 0, gaps: 0, counted: 0, logged: 0, mins: 0, open: 0, steps: 0, openSteps: 0, first: -1, msize: 0, mkids: 0, mcounted: 0, mgaps: 0,
  u: "", rests: 0, f: 0, fk: 0, fb: 0, fc: 0, fl: 0, fgap: 0, fover: 0, fgaps: 0 });

export type Rollup = ReturnType<typeof makeRollup>;
export function makeRollup(c: Base & Parse) {
  const { parseLines, parse, scopeRange, inRange, planPomos } = c;
  // A parent's own number is its size until it's broken down: it counts the larger of its own number and its children.
  // The part not broken down yet is its `gap` (shown as "spare"); children adding up to more is `over` (gold).
  // In a plan the spare time is only shown: the steps are what run, so a plan parent's size is its steps.
  // Every task and parent gets a node; the page itself is node -1, so the page total is what the top-level lines show.
  //   size     what it counts for: steps' estimate, or max(own number, children) for a parent
  //   kids     what its children add up to (plus pomodoros logged on it before it was split)
  //   gap/over own number minus kids / kids minus own number (0 when it has no number of its own)
  //   gaps     spare amount still open anywhere in it (its own gap and its children's)
  //   counted  progress (project): full steps, capped dots, everything when checked off. logged: dots, uncapped
  //   mins     minutes still to run (plan)
  //   open     open steps, plus open gaps in a project; 0 means done. steps / openSteps: steps under it (runnable ones)
  // Mixed units roll up in the parent's unit (docs/MODES.md, Decided 5). Every node also carries its effort in
  // minutes of focus (one pomodoro = `pomo` minutes; the breaks between pomodoros aren't effort), and `u`, the unit it
  // reads in: its own number's unit, else the page's default.
  //   f / fk / fb  its size / what its children add up to / its own number, in minutes of focus
  //   fc / fl      counted / logged progress (project), in minutes of focus
  //   fgap / fover / fgaps  spare, over, and spare still open anywhere in it, in minutes of focus
  //   gap / over   the same two in its own unit (pomodoros, possibly a fraction, or minutes)
  // A project's page totals keep two ledgers, by how the steps run: pomodoros (size, counted, gaps) and minutes
  // (msize, mcounted, mkids, mgaps; `mins` is what's still to run, as in a plan). A pomodoro parent's spare goes into
  // them as whole pomodoros plus the minutes left over; a minute parent's spare is minutes.
  // Memoised like parseLines: one paint asks for it from half a dozen places. Read-only for callers.
  const rollMemo = new WeakMap<PLine[], { pk: string; R: Map<number, RollNode> }>();
  function rollup(doc: Doc, L: PLine[]): Map<number, RollNode> {
    const pk = JSON.stringify(doc.progress || {}), hit = rollMemo.get(L);
    if (hit && hit.pk === pk) return hit.R;
    const R = new Map<number, RollNode>(), prog = doc.progress || {}, plan = doc.kind === 'plan', pomo = c.S.settings.pomo;
    const get = (i: number) => { let g = R.get(i); if (!g) R.set(i, (g = blankNode())); return g; };
    get(-1);
    // A plan parent in h/m is a box of clock time: what its steps take to run, the breaks between its pomodoros included.
    const all = plan ? planPomos(L.filter(isTask).map(({ line, mins, focus, count, isBreak, key }) => ({ line, mins, focus, count, isBreak, key, lead: 0 }))) : [];
    const clockMins = (l: PLine) => { const xs = all.filter((x) => x.line > l.line && x.line <= l.end); return xs.reduce((a, x) => a + x.mins, 0) - (xs.length ? xs[0]!.lead : 0); };
    // Bottom up: a line's children (always below it) are added up before the line itself.
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i]!;
      if (l.type !== 'task' && l.type !== 'group') continue;
      const g = get(i);
      if (isTask(l) && !plan && l.count == null) rollMinutes(g, l, prog[l.key] || 0, i);
      else if (isTask(l)) {
        const count = l.count ?? 0;
        const d = prog[l.key] || 0, complete = plan ? l.done : l.done || d >= count;
        g.size = g.kids = plan ? l.mins : count; g.logged = d; g.steps = 1;
        g.counted = plan ? 0 : complete ? count : Math.min(d, count);
        if (!complete) { g.open = g.openSteps = 1; g.first = i; if (plan) g.mins = l.mins; }
        g.u = l.count != null && !l.isBreak ? 'p' : 'm';
        g.f = g.fk = l.isBreak ? 0 : g.u === 'p' ? count * pomo : l.mins;
        if (!plan) { g.fc = g.counted * pomo; g.fl = d * pomo; }
      } else rollGroup(g, l, plan ? 0 : prog[l.key] || 0, doc.kind, plan ? clockMins(l) : 0);
      const p = get(l.parent);
      p.kids += g.size; p.counted += g.counted; p.logged += g.logged; p.mins += g.mins; p.gaps += g.gaps;
      p.open += g.open; p.steps += g.steps; p.openSteps += g.openSteps;
      p.mkids += g.msize; p.mcounted += g.mcounted; p.mgaps += g.mgaps;
      p.fk += g.f; p.fc += g.fc; p.fl += g.fl; p.fgaps += g.fgaps;
      p.rests += g.rests;
      if (g.first >= 0 && (p.first < 0 || g.first < p.first)) p.first = g.first;
    }
    const top = R.get(-1)!; top.size = top.kids; top.msize = top.mkids; top.f = top.fk;
    top.u = defaultUnit(doc.kind) as 'm' | 'p';
    rollMemo.set(L, { pk, R });
    return R;
  }
  // A parent: its children are added up already. `pre` is progress logged on it before it had steps (pomodoros, or
  // minutes run when it was a line in minutes).
  function rollGroup(g: RollNode, l: PLine, pre: number, kind: Kind, clock: number) {
    const plan = kind === 'plan', pomo = c.S.settings.pomo;
    g.budget = l.budget || 0;
    g.u = g.budget ? (plan ? (l.count != null ? 'p' : 'm') : l.bmins ? 'm' : 'p') : defaultUnit(kind) as 'm' | 'p';
    if (pre) {
      if (l.bmins) { g.mkids += pre; g.mcounted += pre; } else { g.kids += pre; g.logged += pre; g.counted += pre; }
      const fp = l.bmins ? pre : pre * pomo; g.fk += fp; g.fc += fp; g.fl += fp;
    }
    g.fb = !g.budget ? 0 : g.u === 'p' ? (l.count != null ? l.count : g.budget) * pomo : l.mins!;
    g.f = plan ? g.fk : Math.max(g.fb, g.fk);
    if (plan && g.u === 'm') g.fk = clock;
    g.fgap = g.fb ? Math.max(0, g.fb - g.fk) : 0;
    g.fover = g.fb ? Math.max(0, g.fk - g.fb) : 0;
    const inU = (x: number) => (g.u === 'p' ? x / pomo : x);
    g.gap = inU(g.fgap); g.over = inU(g.fover);
    // Spare, for the page's two ledgers: whole pomodoros, and the minutes left over.
    const gp = g.u === 'p' ? Math.floor(g.fgap / pomo + 1e-9) : 0, gm = Math.round((g.fgap - gp * pomo) * 100) / 100;
    g.size = plan ? g.kids : g.kids + gp;
    g.msize = g.mkids + (plan ? 0 : gm);
    if (!g.steps && g.rests) g.open++; // a branch of only rest blocks isn't done before they've run
    if (l.done) { g.rests = 0; g.counted = plan ? 0 : g.size; g.mcounted = g.msize; g.fc = g.f; g.open = g.openSteps = g.mins = g.gaps = g.mgaps = g.fgaps = 0; g.first = -1; }
    else if (g.fgap) { g.fgaps += g.fgap; if (plan) g.gaps += g.fgap; else { g.gaps += gp; g.mgaps += gm; g.open++; } }
  }
  // A project step written in minutes: one block of that length. Its progress is minutes run, so "+10 min" on it
  // (which raises the number in the text) leaves ten minutes to run.
  function rollMinutes(g: RollNode, l: Task, d: number, i: number) {
    const complete = l.done || d >= l.mins;
    // A rest block (`coffee - 10`) runs, but it isn't effort: it adds nothing, and holds nothing open next to real steps.
    if (l.isBreak) { g.u = 'm'; g.rests = complete ? 0 : 1; return; }
    g.size = g.kids = 0; g.msize = l.mins; g.mcounted = complete ? l.mins : Math.min(d, l.mins); g.steps = 1;
    if (!complete) { g.open = g.openSteps = 1; g.first = i; g.mins = Math.max(0, l.mins - d); }
    g.u = 'm'; g.f = g.fk = l.mins; g.fc = g.mcounted; g.fl = d;
  }
  // An amount of effort (minutes of focus) in a unit: `m` → "1h 20m"; `p` → "2p 10m", or a bare "2" when it's whole
  // pomodoros and `bare` is set (a pure-pomodoro branch reads as before: "2 spare", "0/4").
  function fmtP(fm: number, bare?: boolean): string {
    const pomo = c.S.settings.pomo; let p = Math.floor(fm / pomo + 1e-9), m = Math.round(fm - p * pomo);
    if (m >= pomo) { p++; m = 0; }
    if (!m) return bare || !p ? String(p) : `${p}p`;
    return p ? `${p}p ${fmtDur(m)}` : fmtDur(m);
  }
  const fmtU = (fm: number, u: string, bare?: boolean) => (u === 'p' ? fmtP(fm, bare) : fmtDur(fm));
  const wholeP = (fm: number) => { const x = fm / c.S.settings.pomo; return Math.abs(x - Math.round(x)) < 0.02; };
  // "N pomodoros" when it's whole pomodoros, else "2p 10m" / "1h 20m": for hover titles.
  const fmtUWords = (fm: number, u: string) => (u === 'p' && wholeP(fm) ? plural(Math.round(fm / c.S.settings.pomo), 'pomodoro') : fmtU(fm, u));
  // done / size in a node's unit: "1/4" for whole pomodoros, else "1p 15m/3p 5m", or minutes "20m/1h".
  function fracU(g: Pick<RollNode, "u" | "fc" | "f">): [string, string] {
    if (g.u !== 'p') return [fmtDur(g.fc), fmtDur(g.f)];
    const bare = wholeP(g.fc) && wholeP(g.f);
    return [fmtP(g.fc, bare), fmtP(g.f, bare)];
  }
  // The roll-up node for a branch (or a step, or the whole page when key is null).
  function nodeFor(doc: Doc, L: PLine[], key?: LineKey | null): RollNode {
    const R = rollup(doc, L), rg = scopeRange(L, key) || scopeRange(L, null)!;
    if (rg[2] == null) return R.get(-1)!;
    // A parent with no steps under it yet adds up to nothing.
    return R.get(rg[2]) || blankNode();
  }
  // A parent's own number reads as an estimate in the text: 'over' when its steps add up to more, else 'est'.
  function budgetMarks(doc: Doc, L: PLine[]): Record<number, "est" | "over"> {
    const R = rollup(doc, L), out: Record<number, 'est' | 'over'> = {};
    L.forEach((l) => { if (l.type === 'group' && l.budget) out[l.line] = R.get(l.line)!.over ? 'over' : 'est'; });
    return out;
  }

  const isTask = (l: PLine): l is Task => l.type === 'task';
  const projectTasks = (doc: Doc) => parse(doc.text, 'project');
  // A project step is open until it's checked, or its pomodoros (minutes, for a line written in minutes) have run.
  // What's left of a step, in its own unit: "2 pomodoros", "10m".
  const stepLeft = (doc: Doc, x: Task) => (x.count != null ? plural(Math.max(0, x.count - (doc.progress[x.key] || 0)), 'pomodoro') : fmtDur(Math.max(0, x.mins - (doc.progress[x.key] || 0))));
  const isOpen = (doc: Doc, x: Task) => !x.done && (doc.progress[x.key] || 0) < (x.count != null ? x.count : x.mins);
  // Had its time but not checked, so it asks "done?". A rest block (`coffee - 10`) that has run is simply over.
  const isDueStep = (doc: Doc, x: Task) => !x.done && !x.isBreak && !isOpen(doc, x);
  // The next open step, staying on the same one until it's full. Within a branch when scope is set.
  function nextTask(doc: Doc | null | undefined, afterKey?: LineKey | null, scope?: LineKey | null): Task | null {
    if (!doc) return null;
    const L = parseLines(doc.text, 'project'), rg = scopeRange(L, scope) || scopeRange(L, null)!;
    const open = L.filter((x): x is Task => isTask(x) && inRange(rg, x.line) && isOpen(doc, x));
    if (afterKey) { const same = open.find((x) => x.key === afterKey); if (same) return same; }
    return open[0] || null;
  }
  // A project's numbers for the page (or a branch): the same roll-up the answer column shows, so the dock,
  // the sidebar, the zoom heading and `? left` / `? done` always agree with the top-level lines.
  function projectStats(doc: Doc, scope?: LineKey | null) {
    const L = parseLines(doc.text, 'project'), rg = scopeRange(L, scope) || scopeRange(L, null)!, n = nodeFor(doc, L, scope);
    // over: pomodoros logged past a step's estimate. left counts spare pomodoros too; gap is how many of them
    // aren't broken into steps yet.
    let over = 0;
    L.forEach((x) => { if (x.type === 'task' && x.count != null && inRange(rg, x.line)) over += Math.max(0, (doc.progress[x.key] || 0) - x.count); });
    // Lines written in minutes are their own ledger (m…): planned, counted, left (still to run) and spare, in minutes.
    // `any` and `open` cover both, for "is there anything here" and "is anything left".
    const mleft = n.mins + n.mgaps, left = Math.max(0, n.size - n.counted);
    return { planned: n.size, done: n.logged, counted: n.counted, over, left, gap: n.gaps,
      mplanned: n.msize, mcounted: n.mcounted, mleft, mgap: n.mgaps, any: n.size + n.msize > 0, open: left + mleft > 0,
      // The same totals in minutes of focus, for reading the page in one unit (pageFrac, fmtUWords).
      f: n.f, fc: n.fc, fleft: left * c.S.settings.pomo + mleft, fspare: n.fgaps };
  }
  // The dock's summary of a project: pomodoros done of planned (and minutes, when it has lines in minutes), and focus left.
  // Read like a parent with no number: everything in pomodoros, plus leftover minutes (`1p 20m / 10p 5m`).
  const pageFrac = (st: { fc: number; f: number }) => fracU({ u: 'p', fc: st.fc, f: st.f });
  // Branches that are finished: every step done and (in a project) nothing spare left, or checked off.
  function doneBranches(doc: Doc): Set<LineKey> {
    const L = parseLines(doc.text, doc.kind), R = rollup(doc, L), out = new Set<LineKey>();
    L.forEach((l) => { if (l.type === 'group' && !R.get(l.line)!.open) out.add(l.key); });
    return out;
  }
  // How long what's left of a project takes on the clock, run in order nonstop: its pomodoros, a break only between two
  // pomodoros (long every `longEvery`), blocks in minutes and rest blocks as written (Decided 8). The spare part, not
  // split into steps yet, is counted last, as whole pomodoros and then its minutes.
  function projectRunMins(doc: Doc, scope?: LineKey | null): number {
    const L = parseLines(doc.text, 'project'), rg = scopeRange(L, scope) || scopeRange(L, null)!, st = projectStats(doc, scope);
    const { pomo, short, long, longEvery } = c.S.settings, seq: ('p' | number)[] = [];
    L.forEach((x) => {
      if (!isTask(x) || !inRange(rg, x.line) || !isOpen(doc, x)) return;
      const d = doc.progress[x.key] || 0;
      if (x.count != null) for (let k = d; k < x.count; k++) seq.push('p'); else seq.push(x.mins - d);
    });
    for (let k = 0; k < st.gap; k++) seq.push('p');
    if (st.mgap) seq.push(st.mgap);
    let t = 0, n = 0;
    seq.forEach((x, i) => {
      if (x !== 'p') { t += x; return; }
      if (i && seq[i - 1] === 'p') t += n % longEvery === 0 ? long : short;
      t += pomo; n++;
    });
    return t;
  }
  return { rollup, blankNode, fmtP, fmtU, wholeP, fmtUWords, fracU, nodeFor, budgetMarks, isTask, projectTasks, stepLeft, isOpen, isDueStep, nextTask, projectStats, pageFrac, doneBranches, projectRunMins };
}
