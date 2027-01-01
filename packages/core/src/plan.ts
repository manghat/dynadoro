// A plan's blocks: what runs, in what order, and when each starts. Ported from "planSnapshot" and "planSchedule" in web/app.js.
import type { Doc, LineKey } from "./types";
import type { Base, Item, LiveRun, PLine, Pin } from "./ctx";
import type { Clock } from "./clock";
import type { Parse } from "./parse";
import type { Rollup } from "./rollup";

export interface Schedule { tasks: Item[]; live: boolean; finished: boolean; won: boolean; idx: number; at: Map<number, number>; endT: number; total: number; focus: number; breaks: number }

export type Plan = ReturnType<typeof makePlan>;
export function makePlan(c: Base & Parse & Rollup & Clock) {
  const { parseLines, scopeRange, inRange, planPomos, locate, isTask, isActive, planSeg, segTail, subSpent, remainingMs, elapsedMs } = c;
  // Runnable steps of a plan (in reading order, depth first), as the timer will walk them.
  // A parent's spare time (its own number past its steps) is shown, never run.
  // `pin` (pinOf a live run) keeps the running block's place among the run's pomodoros; see planPomos.
  // `from`: a run started at a later line ({ key, skip }) runs from that line down; the lines above it aren't in the
  // run at all (owner, Dec 2026: "start from that line and nothing happens to the ones at the top"). Its place is the
  // start line's, while that line is on the page (checked or not); after that, the keys that were above it.
  // A line for a later day isn't in today's run.
  const isLater = (l: PLine) => !!l.dates?.when && l.dates.when > c.today();
  function planSnapshot(doc: Doc, scope?: LineKey | null, pin?: Pin | null, from?: LiveRun["from"]): Item[] {
    const L = parseLines(doc.text, 'plan'), rg = scopeRange(L, scope); if (!rg) return [];
    const cut = rg[2] != null && rg[0] !== rg[2] ? L[rg[2]!]!.depth : 0; // the path keeps the zoomed branch's own name
    const head = from && L.find((l) => l.type === 'task' && l.key === from.key), skip = from && !head ? new Set(from.skip) : null;
    const items = L.filter(isTask).filter((l) => !l.done && !isLater(l) && inRange(rg, l.line) && (!head || l.line >= head.line) && (!skip || !skip.has(l.key)))
      .map(({ key, title, note, mins, isBreak, line, path, parent, count, focus }) => ({ key, title, note, mins, isBreak, line, path: path.slice(cut), up: parent, count, focus, lead: 0, ends: [] as string[] }));
    planPomos(items, pin);
    // `ends`: the branches inside the run that this block finishes, outermost first.
    const last = new Map<number, number>(), mine = (a: number) => a >= 0 && (rg[2] == null || a > rg[2]);
    items.forEach((x, i) => { for (let a = x.up; mine(a); a = L[a]!.parent) last.set(a, i); });
    return items.map((x, i) => {
      const ends: string[] = []; for (let a = x.up; mine(a); a = L[a]!.parent) if (last.get(a) === i) ends.unshift(L[a]!.title);
      const { up: _, ...item } = x; item.ends = ends; return item;
    });
  }
  // A live run's blocks, as it sees them (its branch, and where it started).
  const runSnap = (doc: Doc, r: LiveRun, pin?: Pin | null) => planSnapshot(doc, r.scope, pin, r.from);
  // The lines above where a run started: not in it, and left as they are.
  const aboveRun = (doc: Doc, l: PLine) => { const r = c.run; return !!(r && r.docId === doc.id && r.kind === 'plan' && r.from && planSnapshot(doc, r.scope).some((x) => x.key === l.key) && !runSnap(doc, r).some((x) => x.key === l.key)); };
  function pinOf(r: LiveRun | null): Pin | null {
    const it = r && r.kind === 'plan' && r.curKey != null && r.items && r.items[r.index];
    return it ? { key: r!.curKey!, index: r!.index, n: it.n0 || 0, lead: !!it.lead } : null;
  }
  // The pin for the block that follows `it` when `it` leaves the run (checked off or deleted). `ran`: it had its focus.
  const pinAfter = (it: Item, key: LineKey, index: number, ran: boolean): Pin => ({ key, index, n: (it.n0 || 0) + (it.segs && ran ? it.count! : 0), lead: !!it.segs && (ran || !!it.lead) });
  const onLead = (r: LiveRun) => { const sg = planSeg(r); return !!(sg && sg.lead); };
  // Pomodoros finished before part k of a block, and the cue a block starts with (its lead break, if it has one).
  const pomosBefore = (it: Item, k: number) => it.segs!.slice(0, k).filter((sg) => !sg.isBreak).length;
  const cueOf = (it: Item): 'break' | 'focus' => (it.isBreak || (it.segs && it.segs[0]!.isBreak) ? 'break' : 'focus');
  // When each block of a plan starts and ends, honouring a live run. Runs the run's branch, or the zoomed one.
  function planSchedule(doc: Doc): Schedule {
    const r = c.run, now = c.now();
    const mine = !!r && r.docId === doc.id && r.kind === 'plan';
    const live = mine && isActive(r), finished = mine && r.phase === 'done';
    const tasks = live || finished ? runSnap(doc, r!, live ? pinOf(r) : null) : planSnapshot(doc, doc.zoom);
    // During won time the block at idx hasn't started: it starts when the won time runs out.
    const won = live && !!r!.won;
    const idx = live ? (r!.curKey == null ? tasks.length : locate(tasks, r!.curKey, r!.index)) : -1;
    const at = new Map<number, number>(); let t = won ? now + remainingMs() : now;
    tasks.forEach((x, i) => {
      if (live && i < idx) return;
      if (live && !won && i === idx) { at.set(x.line, now - elapsedMs() - subSpent(r!) * 60000); t = now + remainingMs() + segTail(r!) * 60000; return; }
      at.set(x.line, t); t += x.mins * 60000;
    });
    const total = tasks.reduce((a, x) => a + x.mins, 0);
    const focus = tasks.reduce((a, x) => a + x.focus, 0);
    return { tasks, live, finished, won, idx, at, endT: t, total, focus, breaks: total - focus };
  }
  // When a step ends on the current schedule.
  const stepEnd = (P: Schedule, i: number) => (P.live && !P.won && i === P.idx ? c.now() + remainingMs() + segTail(c.run!) * 60000 : P.at.get(P.tasks[i]!.line)! + P.tasks[i]!.mins * 60000);
  // When a plan block's own time starts (after its lead break), for the start time on its line.
  const shownAt = (P: Schedule, i: number) => P.at.get(P.tasks[i]!.line)! + (P.tasks[i]!.lead || 0) * 60000;
  return { isLater, planSnapshot, runSnap, aboveRun, pinOf, pinAfter, onLead, pomosBefore, cueOf, planSchedule, stepEnd, shownAt };
}
