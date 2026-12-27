// Reading the running timer: which block, how long is left, what it's called. Nothing here changes it (that's timer.ts).
// Timestamps, never decrements: accurate through sleep, throttling and relaunches. Ported from "Timer engine" in web/app.js.
import type { Doc, LineKey, PomoSeg } from "./types";
import type { Ask, Base, Item, LiveRun, LogEntry, PLine } from "./ctx";
import type { Parse } from "./parse";
import type { Rollup } from "./rollup";

export interface SegInfo { title: string; note: string; isBreak: boolean; won?: boolean; path: string[] }
export interface OpenAsk extends Omit<Ask, "title"> { docId: string; doc: Doc; line: PLine; kind: Doc["kind"] }

export type Clock = ReturnType<typeof makeClock>;
export function makeClock(c: Base & Parse & Rollup) {
  const { parseLines, scopeRange } = c;
  const docById = (id?: string | null): Doc | undefined => c.S.docs.find((d) => d.id === id);
  const docName = (d: Doc) => d.name || (d.kind === 'plan' ? 'Untitled plan' : 'Untitled project');

  // A plan shows a clock time on every step, on every keystroke: format each minute once.
  const CLOCK = new Intl.DateTimeFormat(c.host.locale ? [c.host.locale] : [], { hour: 'numeric', minute: '2-digit', timeZone: c.host.timeZone });
  const clocks = new Map<number, { clock: string; period: string }>();
  const timeParts = (t: number) => {
    const min = Math.floor(t / 60000), had = clocks.get(min); if (had) return had;
    const parts = CLOCK.formatToParts(new Date(min * 60000));
    const v = { clock: parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim(), period: parts.find((p) => p.type === 'dayPeriod')?.value || '' };
    if (clocks.size > 1000) clocks.clear();
    clocks.set(min, v); return v;
  };

  const fmtTime = (t: number) => { const p = timeParts(t); return p.period ? `${p.clock} ${p.period}` : p.clock; };

  const isActive = (r: LiveRun | null): r is LiveRun & { phase: 'running' | 'paused' } => !!r && (r.phase === 'running' || r.phase === 'paused');
  // Inside a plan block in pomodoros the run is on part `sub` of its `segs` (focus, break, focus …). `subKey` ties
  // that to the block, so moving to another block (or the text shifting it) starts it from its first part.
  // `subSpent` / `subBreaks`: minutes the earlier parts took (all, and the breaks among them).
  const subOf = (r: LiveRun) => (r.subKey != null && r.subKey === r.curKey ? r.sub || 0 : 0);
  const subSpent = (r: LiveRun) => (r.subKey != null && r.subKey === r.curKey ? r.subSpent || 0 : 0);
  function planSeg(r: LiveRun | null): PomoSeg | null {
    const it = r && r.kind === 'plan' && !r.won ? r.items?.[r.index] : null;
    if (!r || !it || !it.segs || r.more === it.key) return null;
    return it.segs[Math.min(subOf(r), it.segs.length - 1)]!;
  }
  // Minutes of the running block still to come after the part that's running now (0 for a plain block).
  function segTail(r: LiveRun): number {
    if (!planSeg(r)) return 0;
    return r.items[r.index]!.segs!.slice(subOf(r) + 1).reduce((a, sg) => a + sg.mins, 0);
  }
  const leadSpent = (r: LiveRun) => (r.subKey != null && r.subKey === r.curKey ? r.subLead || 0 : 0);
  function segMins(): number {
    const r = c.run; if (!r) return 0;
    if (r.kind === 'plan') { if (r.won) return r.won.ms / 60000; const it = r.items[r.index], sg = planSeg(r); return sg ? sg.mins : it ? it.mins : 0; }
    return r.isBreak ? (r.long ? c.S.settings.long : c.S.settings.short) : r.mins || c.S.settings.pomo;
  }
  const segTotal = () => Math.max(0, segMins() * 60000 + (c.run!.extra || 0));
  const elapsedMs = () => (c.run!.pausedAt || c.now()) - c.run!.segStart;
  const remainingMs = () => isActive(c.run) ? Math.max(0, segTotal() - elapsedMs()) : 0;
  const fracDone = () => { const t = segTotal(); return t ? Math.min(1, Math.max(0, 1 - remainingMs() / t)) : 0; };
  function segInfo(): SegInfo | null {
    const r = c.run; if (!r) return null;
    // Won time (or a breather) is yours: it reads like a break (mint, no ambience), named after what you finished.
    if (r.won) return { title: r.won.kind === 'breather' ? 'A breather' : `${r.won.title}, done.`, note: '', isBreak: true, won: true, path: [] };
    if (r.kind === 'plan') {
      const it: Partial<Item> = r.items[r.index] || {}, sg = planSeg(r);
      if (sg && sg.isBreak) return { title: sg.long ? 'Long break' : 'Short break', note: sg.lead ? `Between pomodoros. Then ${it.title}.` : `Between pomodoros of ${it.title}.`, isBreak: true, path: sg.lead ? it.path || [] : [...(it.path || []), it.title || ''] };
      return { title: it.title || '', note: it.note || '', isBreak: !!it.isBreak, path: it.path || [] };
    }
    if (r.isBreak) return { title: r.long ? 'Long break' : 'Short break', note: r.branchDone ? `${r.branchDone} is finished, every piece of it.` : r.long ? 'You earned it. Go further than the kitchen.' : 'Stand up, breathe, look at something far away.', isBreak: true, path: [] };
    return { title: r.title || '', note: r.note || '', isBreak: !!r.rest, path: taskPath(docById(r.docId), r.taskKey, r.scope) };
  }
  // Where a step sits ("Launch › Write the copy"), relative to the branch the run is scoped to.
  function taskPath(doc: Doc | undefined, key?: LineKey | null, scope?: LineKey | null): string[] {
    if (!doc || !key) return [];
    const L = parseLines(doc.text, doc.kind), t = L.find((x) => x.type === 'task' && x.key === key); if (!t) return [];
    const rg = scope ? scopeRange(L, scope) : null;
    return rg && rg[0] !== rg[2] ? t.path.slice(L[rg[2]!]!.depth) : t.path;
  }
  // A run that's waiting at the start of its next block (held) isn't busy: starting something else loses nothing.
  function busyRun(): boolean { const r = c.run; return isActive(r) && !r.held && !(r.kind === 'project' && r.isBreak); }
  const scopeTitle = (doc: Doc, key?: LineKey | null) => { const L = parseLines(doc.text, doc.kind), rg = scopeRange(L, key); return rg && rg[2] != null ? L[rg[2]]!.title : docName(doc); };
  function tookOf(log: LogEntry[] | null | undefined, key: LineKey): { mins: number; planned: number } | null {
    const es = (log || []).filter((x) => x.key === key); if (!es.length) return null;
    return { mins: es.reduce((a, x) => a + x.mins, 0), planned: es.reduce((a, x) => a + (x.planned || 0), 0) };
  }
  function activeAsk(): OpenAsk | null {
    const r = c.run, a = r && r.ask ? { ...r.ask, docId: r.docId } : c.askView; if (!a) return null;
    const doc = docById(a.docId), l = doc && parseLines(doc.text, doc.kind).find((x) => x.type === 'task' && x.key === a.key);
    return l && !l.done ? { ...a, doc, line: l, kind: doc.kind } : null;
  }
  const askOpenOn = (doc: Doc, key: LineKey) => { const a = activeAsk(); return !!a && a.doc.id === doc.id && a.key === key; };
  // Ten more minutes on a plan block needs the run to be that plan's (it goes back to the block).
  const canMoreTime = (doc: Doc) => !!c.run && c.run!.docId === doc.id && c.run!.kind === 'plan';
  // The page line a run is on: the plan's block, or the project's step (none during a project's break).
  function runTaskLine(r: LiveRun | null, doc?: Doc | null): number {
    if (!doc || !isActive(r)) return -1;
    if (r.kind === 'plan') { const it = r.items && r.items[r.index]; const t = it && c.parse(doc.text, 'plan').find((x) => x.key === it.key); return t ? t.line : -1; }
    const t = r.isBreak ? null : c.projectTasks(doc).find((x) => x.key === r.taskKey);
    return t ? t.line : -1;
  }
  // The last minute of a focus block: a nudge, not an alarm (the ✓ breathes, "+5 min" shows).
  function lastMinute(): boolean {
    const r = c.run;
    return !!r && r.phase === 'running' && !r.won && !segInfo()!.isBreak && segTotal() >= 180000 && remainingMs() <= 60000;
  }
  return { docById, docName, timeParts, fmtTime, isActive, subOf, subSpent, planSeg, segTail, leadSpent, segMins, segTotal, elapsedMs, remainingMs, fracDone, segInfo, taskPath, busyRun, scopeTitle,
    tookOf, activeAsk, askOpenOn, canMoreTime, runTaskLine, lastMinute };
}
