// The timer: starting, moving on, finishing early, asking "done?", and following the page while it runs.
// Timestamps, never decrements: accurate through sleep, throttling and relaunches. Nothing here sets a timer of its own:
// the app calls tick(). Ported from "Timer engine" and "Wins" in web/app.js; the state it writes is the same, field for field.
import type { Cue, Doc, LineKey } from "./types";
import type { Base, Item, LiveRun, LogEntry, PLine, Task } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { Outline } from "./outline";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";

type Next = Pick<LiveRun, "lastKey" | "scope">;
export interface Target { title: string; line?: number; index?: number; group?: PLine; step?: Task; within?: LineKey }

export type Timer = ReturnType<typeof makeTimer>;
export function makeTimer(c: Base & Parse & Rollup & Outline & Clock & Plan & Links & Pages) {
  const { parseLines, scopeRange, inRange, locate, isTask, projectTasks, isOpen, isDueStep, nextTask, projectStats, doneBranches, toggleChecks, docById, isActive, subOf, subSpent, planSeg, segTail, leadSpent, segTotal, elapsedMs,
    remainingMs, segInfo, runTaskLine, tookOf, askOpenOn, canMoreTime, planSnapshot, runSnap, pinOf, pinAfter, onLead, cueOf, planSchedule, creditStep, onDocText, bumpEstimate } = c;
  const commit = () => c.commit();

  // ─── What it says to the outside ───
  // Another of your devices is the one in use: this one stays quiet about what happens on its own.
  const quiet = () => !!c.host.quiet?.();
  function fired(cue: Cue, manual?: boolean) {
    if (manual || !quiet()) c.cue(cue, !!manual);
    if (cue === 'done') celebrateEnd();
  }
  const celebrateStep = (doc: Doc, key: LineKey, nth?: number) => {
    const l = parseLines(doc.text, doc.kind).find((x) => x.type === 'task' && x.key === key);
    c.host.celebrate?.({ kind: 'step', docId: doc.id, key, ...(l ? { title: l.title } : {}), ...(nth ? { nth } : {}) });
  };
  function celebrateEnd() {
    const r = c.run; if (!r) return;
    const doc = docById(r.docId), branch = r.branchDone || r.wonBranch;
    if (r.kind === 'plan') return c.host.celebrate?.({ kind: 'plan', docId: r.docId });
    const whole = doc && !nextTask(doc, null, r.scope) && !projectStats(doc, r.scope).open && !r.scope;
    c.host.celebrate?.(whole ? { kind: 'project', docId: r.docId } : { kind: 'branch', docId: r.docId, ...(branch ? { title: branch } : {}) });
  }

  // ─── Intentional starts (docs/PRODUCT.md, "Intentional starts") ───
  // A focus block that would start while you're away waits at its start (a pause at full time, `r.held`) until you start
  // it. Breaks still start on their own. An end the clock only notices late (the machine was asleep) counts as away.
  const AWAY_MS = 2 * 60000;
  function awayAt(end: number): boolean {
    if (c.now() - end > 90000) return true; // noticed late: asleep, or nobody was there to hear it
    if (!c.host.lastActive) return false; // nobody is watching for input, so it doesn't guess
    return end - c.host.lastActive() >= AWAY_MS;
  }
  function holdsAt(end: number): boolean {
    if (quiet() && (c.S.settings.startNext || 'ask') === 'away') return false; // you're on another device
    const m = c.S.settings.startNext || 'ask';
    return m === 'ask' || (m === 'away' && awayAt(end));
  }
  // Wait at the start of the block the run now points at: paused at full time, so the schedule, the line and the
  // keys all treat it as the block that's next. Starting it is a resume (cmd toggle).
  function hold(r: LiveRun, end: number) {
    Object.assign(r, { phase: 'paused', pausedAt: end, segStart: end, extra: 0, held: { at: end, away: (c.S.settings.startNext || 'ask') === 'away' } });
  }

  // ─── Starting ───
  // Start the block's focus straight away, without the break before it.
  const skipLead = (r: LiveRun) => { if (r.items[r.index]!.lead) Object.assign(r, { sub: 1, subKey: r.curKey, subSpent: 0, subBreaks: 0, subLead: 0 }); };
  function afterStart(cue: Cue) {
    const f = c.S.settings.focusStart; if (f === 'on' || f === 'off') c.S.settings.focusMode = f === 'on';
    fired(cue, true); commit();
  }
  // Runs the plan from the top, or just one branch of it (scope = the zoomed line's key); `from` starts at a later block (⌥⌘↵).
  function restartPlan(docId: string, scope: LineKey | null = null, from = 0): boolean {
    const doc = docById(docId); if (!doc) return false;
    const all = planSnapshot(doc, scope); if (!all[from]!) return false;
    // From a later line: only that line and the ones after it run (the pomodoros count from there too).
    const start = from ? { key: all[from]!.key, skip: all.slice(0, from).map((x) => x.key) } : null;
    const items = start ? planSnapshot(doc, scope, null, start) : all;
    const now = c.now();
    const r: LiveRun = { docId, kind: 'plan', phase: 'running', items, index: 0, curKey: items[0]!.key, scope, from: start, log: [], segStart: now, pausedAt: null, extra: 0, startedAt: now };
    // Started at a block whose break is before it (⌥⌘↵): nothing ran before it, so it starts with its focus.
    skipLead(r); c.run = r;
    afterStart(items[0]!.isBreak ? 'break' : 'focus');
    return true;
  }
  // `within` keeps a run inside the branch it started in (the next pomodoro after a break); otherwise the zoom decides.
  function startPomodoro(docId: string, key: LineKey, within?: LineKey | null): boolean {
    const doc = docById(docId), task = doc && projectTasks(doc).find((x) => x.key === key); if (!task) return false;
    const now = c.now(), L = parseLines(doc.text, 'project'), want = within !== undefined ? within : doc.zoom, zr = want ? scopeRange(L, want) : null;
    const scope = zr && inRange(zr, task.line) ? want : null;
    c.S.run = { docId, kind: 'project', phase: 'running', isBreak: false, long: false, taskKey: key, lastKey: key, title: task.title, note: task.note, scope, segStart: now, pausedAt: null, extra: 0, startedAt: now, mins: choreMins(doc, task), rest: !!task.isBreak };
    afterStart(task.isBreak ? 'break' : 'focus');
    return true;
  }
  // ⌘↵ starts where you are: the caret's line decides. A step starts that step (a plan runs on from it, the blocks above
  // count as behind you); a parent starts its first open step and stays inside it; a note starts the step it's under;
  // a line between steps starts the next step below it; a done step, the next open one after it. With the caret off
  // the page (or nothing open below it) the page starts from the top, as before. If a run is already here, ⌘↵ on its
  // line carries on with it (resume, start the block that's waiting, spend won time); on another step it switches,
  // asking for a second press only when that would cut a running block short.
  function startTarget(d: Doc | undefined, f: number): Target | null {
    if (!d || f < 0) return null;
    const L = parseLines(d.text, d.kind); if (!L[f]!) return null;
    let l: PLine = L[f]!;
    while (l.type !== 'task' && l.type !== 'group' && l.parent >= 0) l = L[l.parent]!;
    const zr = d.zoom ? scopeRange(L, d.zoom) : null, inZoom = (x: { line: number }) => !zr || inRange(zr, x.line);
    if (d.kind === 'project') {
      if (l.type === 'group') { const n = nextTask(d, null, l.key); return n ? { step: n, within: l.key, title: n.title } : null; }
      if (isTask(l) && isOpen(d, l)) return { step: l, title: l.title };
      const n = L.find((x): x is Task => isTask(x) && x.line > f && inZoom(x) && isOpen(d, x));
      return n ? { step: n, title: n.title } : null;
    }
    if (l.type === 'group') { const items = planSnapshot(d, l.key); return items.length ? { group: l, line: items[0]!.line, title: l.title } : null; }
    const items = planSnapshot(d, d.zoom);
    let i = l.type === 'task' ? items.findIndex((x) => x.line === l.line) : -1;
    if (i < 0) i = items.findIndex((x) => x.line > f);
    return i >= 0 ? { index: i, line: items[i]!.line, title: items[i]!.title } : null;
  }
  // Is that where the run on this page already is (or is about to be)?
  function targetIsRun(d: Doc, r: LiveRun, t: Target): boolean {
    if (d.kind === 'project') {
      if (r.phase === 'ready') { const n = nextTask(d, r.lastKey, r.scope); return !!n && n.key === t.step!.key && !t.within; }
      return !r.isBreak && r.taskKey === t.step!.key;
    }
    const cur = runTaskLine(r, d);
    if (t.group) { const L = parseLines(d.text, d.kind); return cur > t.group.line && cur <= L[t.group.line]!.end; }
    return cur >= 0 && cur === t.line;
  }

  // ─── The buttons ───
  function cmd(what: 'toggle' | 'skip' | 'restart' | 'add5' | 'stop'): boolean {
    const r = c.run; if (!r) return false;
    const now = c.now();
    switch (what) {
      case 'toggle':
        if (r.phase === 'running') { r.pausedAt = now; r.phase = 'paused'; }
        else if (r.phase === 'paused') {
          r.segStart += now - r.pausedAt!; r.pausedAt = null; r.phase = 'running';
          // Starting a block that waited for you: it starts now, with its own cue, like any start.
          if (r.held) { r.held = null; fired(heldCue(r), true); }
        }
        else if (r.phase === 'ready') return readyPrimary();
        else return false;
        break;
      case 'skip':
        if (!isActive(r)) return false;
        if (r.phase === 'paused') { r.segStart += now - r.pausedAt!; r.pausedAt = null; r.phase = 'running'; r.held = null; }
        r.extra = (r.extra || 0) - remainingMs();
        advance(true); return true;
      case 'restart':
        if (!isActive(r) || r.held) return false;
        r.segStart = now; r.extra = 0; if (r.phase === 'paused') r.pausedAt = now;
        break;
      case 'add5':
        if (!isActive(r)) return false;
        r.extra = (r.extra || 0) + 300000;
        break;
      case 'stop': c.run = null; break;
      default: return false;
    }
    commit(); return true;
  }
  function readyAction(act: 'break' | 'skipbreak' | 'go' | 'clear', key?: LineKey): boolean {
    const r = c.run; if (!r) return false;
    if (act === 'break') { r.pending = false; r.phase = 'running'; r.segStart = c.now(); r.pausedAt = null; r.extra = 0; fired('break', true); commit(); return true; }
    else if (act === 'skipbreak') { r.pending = false; commit(); return true; }
    else if (act === 'go') return startPomodoro(r.docId, key!, r.scope || undefined);
    c.run = null; commit(); return true;
  }
  function readyPrimary(): boolean {
    const r = c.run; if (!r || r.phase !== 'ready') return false;
    if (r.pending) return readyAction('break');
    const n = docById(r.docId), t = n && nextTask(n, r.lastKey, r.scope); return !!t && readyAction('go', t.key);
  }

  // ─── Moving on ───
  // The next part of a pomodoro block: returns its cue. The block itself carries on (no log, no "done?").
  function nextSub(r: LiveRun, end: number): Cue {
    const k = subOf(r), it = r.items[r.index]!, took = segTotal() / 60000, brk = it.segs![k]!.isBreak && !it.segs![k]!.lead ? took : 0;
    // The break before the block isn't the line's own time: the log leaves it out (`subLead`).
    Object.assign(r, { subLead: it.segs![k]!.lead ? took : r.subKey === r.curKey ? r.subLead || 0 : 0, subBreaks: (r.subKey === r.curKey ? r.subBreaks || 0 : 0) + brk, subSpent: subSpent(r) + took, sub: k + 1, subKey: r.curKey, extra: 0, segStart: end });
    return it.segs![k + 1]!.isBreak ? 'break' : 'focus';
  }
  // Move past every block whose time has elapsed (catch-up safe).
  function advance(manual?: boolean) {
    const r = c.run;
    if (!r || r.phase !== 'running') return;
    let cue: Cue | null = null, n = 0;
    while (c.run === r && r.phase === 'running' && c.now() >= r.segStart + segTotal() && n++ < 500) {
      const end = r.segStart + segTotal();
      if (r.kind === 'plan' && r.won) {
        // Won time ran out: the next block starts when it would have (its own cue). r.index already points at it.
        r.won = null; r.extra = 0;
        if (r.index >= r.items.length) { r.phase = 'done'; r.finishedAt = end; cue = 'done'; break; }
        r.curKey = r.items[r.index]!.key; r.segStart = end;
        cue = cueOf(r.items[r.index]!);
        if (!manual && startsFocus(r) && holdsAt(end)) { hold(r, end); cue = 'held'; break; }
        continue;
      }
      if (r.kind === 'plan') {
        // How long the block really took (+5 min, early finishes), for an honest estimate vs actual.
        // Ten more minutes on a step is time spent, not more planned.
        const it = r.items[r.index]!, part = planSeg(r);
        if (part && !part.isBreak) creditStep(docById(r.docId), it!.key, 1, part.mins);
        else if (it && !it.segs && !it.isBreak) creditStep(docById(r.docId), it!.key, 0, segTotal() / 60000);
        if (part && subOf(r) < it.segs!.length - 1) {
          cue = nextSub(r, end);
          if (!manual && cue === 'focus' && holdsAt(end)) { hold(r, end); cue = 'held'; break; }
          continue;
        }
        if (it) logTook(r, { key: it.key, mins: segTotal() / 60000 + subSpent(r) - leadSpent(r), planned: r.more === it.key ? 0 : it.mins - (it.lead || 0), breaks: r.subKey === r.curKey ? r.subBreaks || 0 : 0 });
        r.subKey = null;
        // Time's up is not done: a focus block that ends unchecked asks (the next block still starts).
        if (it && !it.isBreak) r.ask = { key: it.key, title: it.title, stage: 'q' };
        r.more = null;
      }
      r.extra = 0;
      if (r.kind === 'plan') {
        r.index++;
        if (r.index >= r.items.length) { r.phase = 'done'; r.finishedAt = end; cue = 'done'; break; }
        r.curKey = r.items[r.index]!.key; r.segStart = end;
        cue = cueOf(r.items[r.index]!);
        if (!manual && startsFocus(r) && holdsAt(end)) { hold(r, end); cue = 'held'; break; }
      } else if (!r.isBreak && r.mins) {
        cue = endChore(r);
      } else if (!r.isBreak) {
        const doc = docById(r.docId), before = doc ? doneBranches(doc) : new Set<LineKey>();
        // Won time already counted its pomodoro. Bonus minutes on the next step count once they reach half a pomodoro.
        const counts = doc && r.taskKey && (!r.bonus || bonusCounts(r, end - r.segStart));
        if (counts) doc!.progress[r.taskKey!] = (doc.progress[r.taskKey!] || 0) + 1;
        c.S.pomoStreak = (c.S.pomoStreak || 0) + 1;
        r.branchDone = (doc ? finishedBranch(doc, before, r.scope) : null) || r.wonBranch || null;
        // The last planned pomodoro on a step isn't proof it's done: the break asks.
        if (counts) {
          const t = projectTasks(doc!).find((x) => x.key === r.taskKey);
          if (t && !t.done && doc!.progress[t.key]! >= t.count!) r.ask = { key: t.key, title: t.title, count: t.count!, stage: 'q' };
        }
        r.lastKey = r.taskKey || r.lastKey; r.taskKey = null;
        r.won = null; r.bonus = false; r.wonBranch = null; r.toast = null;
        // The done cue means something real finished: a branch, or everything (nothing runnable and nothing spare).
        cue = doc && ((!nextTask(doc, null, r.scope) && !projectStats(doc, r.scope).open) || r.branchDone) ? 'done' : 'break';
        // A break only comes between pomodoros (Decided 8): next up is a block in minutes, so no break.
        if (!breakFollows(doc, r)) { choreReady(r, r.lastKey, r.branchDone); r.chore = 'pomo'; continue; }
        r.isBreak = true; r.long = c.S.pomoStreak % c.S.settings.longEvery === 0;
        if (c.S.settings.autoBreak) r.segStart = end; else { r.phase = 'ready'; r.pending = true; }
      } else {
        r.phase = 'ready'; r.pending = false; cue = 'focus';
      }
    }
    if (cue) fired(cue, manual);
    // The app asks every second; only a change is worth telling anyone about.
    if (n || manual) c.commit(manual ? 'local' : 'tick');
  }
  // Does the block the plan run now points at open with focus (not a break line, not the break before its pomodoros)?
  function startsFocus(r: LiveRun): boolean {
    const it = r.kind === 'plan' && !r.won && r.items[r.index]; if (!it || it.isBreak) return false;
    const sg = planSeg(r); return !(sg && sg.isBreak);
  }
  const heldCue = (r: LiveRun): Cue => (r.kind === 'plan' && r.items[r.index] && subOf(r) === 0 ? cueOf(r.items[r.index]!) : 'focus');
  // not a rounded-up pomodoro, then asks "done?". No break after it and no pomodoro counted: `r.mins` marks the run.
  function choreMins(doc: Doc, task: Task): number | null {
    if (task.count != null) return null;
    const left = task.mins - (doc.progress[task.key] || 0);
    return Math.max(1, left > 0 ? left : task.mins);
  }
  function endChore(r: LiveRun): Cue {
    const doc = docById(r.docId), before = doc ? doneBranches(doc) : new Set<LineKey>(), key = r.taskKey;
    if (doc && key) doc.progress[key] = Math.round(((doc.progress[key] || 0) + r.mins!) * 100) / 100;
    const t = doc && key && projectTasks(doc).find((x) => x.key === key);
    if (t && !t.done && !t.isBreak && !isOpen(doc, t)) r.ask = { key: t.key, title: t.title, stage: 'q' };
    choreReady(r, key, doc ? finishedBranch(doc, before, r.scope) : null);
    return doc && (!nextTask(doc, null, r.scope) && !projectStats(doc, r.scope).open) ? 'done' : 'break';
  }
  // After a pomodoro in a project: does a break follow? Only when the step the run picks next is a pomodoro too.
  // With nothing next (the project or branch is finished, or only spare is left), the break comes as before.
  // The step the run picks after the running pomodoro, as if it had counted.
  function upNextAfter(doc: Doc | undefined, r: LiveRun) {
    if (!doc || !r.taskKey) return null;
    return nextTask({ ...doc, progress: { ...doc.progress, [r.taskKey]: (doc.progress[r.taskKey] || 0) + 1 } }, r.taskKey, r.scope);
  }
  function breakFollows(doc: Doc | undefined, r: Next): boolean {
    const n = doc && nextTask(doc, r.lastKey, r.scope);
    return !n || n.count != null;
  }
  function choreReady(r: LiveRun, key?: LineKey | null, branch?: string | null) {
    Object.assign(r, { lastKey: key || r.lastKey, taskKey: null, mins: null, chore: r.rest ? 'rest' : true, rest: false, branchDone: branch || null, won: null, bonus: false, toast: null, wonBranch: null,
      isBreak: false, phase: 'ready', pending: false, pausedAt: null, extra: 0 });
  }
  // The outermost branch that this pomodoro just finished (inside the run's scope), if any.
  function finishedBranch(doc: Doc, before: Set<LineKey>, scope?: LineKey | null): string | null {
    const L = parseLines(doc.text, doc.kind), after = doneBranches(doc), rg = scopeRange(L, scope);
    const fresh = L.filter((l) => l.type === 'group' && after.has(l.key) && !before.has(l.key) && (!scope || inRange(rg!, l.line)));
    return fresh.length ? fresh.sort((a, b) => a.depth - b.depth)[0]!.title : null;
  }
  function previewBreak(): { long: boolean; mins: number; title: string } {
    const isLong = ((c.S.pomoStreak || 0) + 1) % c.S.settings.longEvery === 0;
    return { long: isLong, mins: isLong ? c.S.settings.long : c.S.settings.short, title: isLong ? 'Long break' : 'Short break' };
  }

  // ─── Editing the page while it runs ───
  // Edits to a running plan settle for a moment before the timer adopts them,
  // so typing "45" over "30" never passes through "4" and ends the block.
  let syncAt: number | null = null, elsewhere = false, arriving = false;
  c.runEdited = (doc) => {
    // From elsewhere: arrive() decides when to follow. (A linked page changing its plan's line still counts.)
    if (arriving && doc) return;
    syncAt = c.now() + 1200;
    if (arriving) return;
    elsewhere = false;
    // The running line just got checked off: the timer reacts now, not after the usual quiet.
    if (doc && runLineChecked(doc)) flushRunSync();
  };
  // Pages change from another device or tab. A running plan follows once they've been quiet for a moment: every change
  // starts the wait again, since someone may be typing over there. Nobody here moved the timer, so it isn't reported as
  // a person's change (this device's timer would look like the newest one), unless an edit made here is still settling.
  function arrive(change: () => void) {
    const editing = syncAt != null && !elsewhere;
    arriving = true;
    try { change(); } finally { arriving = false; }
    if (c.run?.kind === 'plan') syncAt = c.now() + 1200;
    elsewhere = syncAt != null && !editing;
  }
  function flushRunSync() {
    if (syncAt == null) return;
    const theirs = elsewhere, was = theirs ? JSON.stringify(c.run) : '';
    syncAt = null; elsewhere = false;
    const synced = syncRunFromDoc();
    if (!synced) return;
    if (synced !== true) fired(synced, true);
    if (!theirs) commit(); else if (JSON.stringify(c.run) !== was) c.commit('tick');
    advance();
  }
  function tick() { if (syncAt != null && c.now() >= syncAt) flushRunSync(); advance(); }
  // Re-reads a running plan from its text. If the running step was checked off or deleted, it counts as
  // finished: its time is logged and the next step starts fresh (it doesn't inherit the elapsed minutes).
  // Returns false (nothing to do), true, or the cue to play when the run moved on.
  function syncRunFromDoc(): boolean | Cue {
    const r = c.run; if (!r) return false;
    const doc = docById(r.docId); if (!doc) return false;
    if (r.kind === 'plan') {
      if (r.phase === 'done') return false;
      let items = runSnap(doc, r, pinOf(r));
      const old = r.items || [];
      if (r.won) return syncWon(r, items, old, doc);
      const gone: boolean = isActive(r) && r.curKey != null && old.length > 0 && !items.some((x) => x.key === r.curKey);
      if (gone) {
        const now = c.now(), it = old[r.index]!, spent = Math.max(0, (r.pausedAt || now) - r.segStart) / 60000 + subSpent(r) - leadSpent(r), resting = onLead(r);
        const left = Math.max(0, segTotal() - elapsedMs()) + segTail(r) * 60000;
        const inBreaks = r.subKey === r.curKey ? r.subBreaks || 0 : 0;
        const part = planSeg(r);
        r.subKey = null;
        // Still on the break before it: it never ran, so there's nothing to log or win, and the break carries on.
        if (it && !resting) logTook(r, { key: it.key, mins: spent, planned: r.more === it.key ? 0 : it.mins - (it.lead || 0), breaks: inBreaks });
        r.more = null;
        // Checked off (not deleted) while it ran: finishing early is a win.
        const line = it && parseLines(doc.text, 'plan').find((l) => l.type === 'task' && l.key === it.key);
        const won = !!(line && line.done && !it.isBreak && !resting);
        // As in a project, a pomodoro checked off early counts.
        if (won) creditStep(doc, it.key, part && !part.isBreak ? 1 : 0, spent);
        // Carry on with the first step after it that still exists (or after the last step already passed).
        const has = (x: Item) => items.some((y) => y.key === x.key);
        const after = old.slice(r.index + 1).find(has), before = old.slice(0, r.index).reverse().find(has);
        const idx = after ? locate(items, after.key, r.index) : before ? locate(items, before.key, r.index - 1) + 1 : 0;
        const atEnd = idx >= items.length;
        if (it && after) items = runSnap(doc, r, pinAfter(it, items[idx]!.key, idx, !resting));
        if (resting && !atEnd && items[idx]!.lead) { r.items = items; r.index = idx; r.curKey = items[idx]!.key; return true; }
        r.extra = 0; r.segStart = now; if (r.phase === 'paused') r.pausedAt = now;
        if (won) {
          const nth = winTally(); celebrateStep(doc, it!.key, nth);
          // Won time: the rest of the step's box is yours, and later blocks keep their start times.
          if (left >= 60000 && c.S.settings.earlyFinish !== 'roll') {
            r.won = { kind: 'won', title: it.title, key: it.key, ms: left, mins: Math.round(left / 60000), nth };
            if (atEnd) { r.items = old; r.index = old.length; r.curKey = null; } else { r.items = items; r.index = idx; r.curKey = items[idx]!.key; }
            return 'win';
          }
          // Roll on: the next step starts now; a note offers the minutes back as a breather for a few seconds.
          if (left >= 60000 && !atEnd) r.toast = { kind: 'roll', title: it.title, mins: Math.round(left / 60000), ms: left, until: now + 9000 };
        }
        if (atEnd) { r.items = old; r.index = old.length; r.phase = 'done'; r.pausedAt = null; r.finishedAt = now; return 'done'; }
        r.items = items; r.index = idx; r.curKey = items[idx]!.key;
        return won ? 'win' : cueOf(items[idx]!);
      }
      if (!items.length) return false;
      const idx = locate(items, r.curKey, r.index);
      r.items = items; r.index = idx; r.curKey = items[idx]!.key;
      return true;
    }
    if (r.taskKey) {
      const t = projectTasks(doc).find((x) => x.key === r.taskKey);
      if (t && t.done && isActive(r) && !r.isBreak) return projectEarly(r, doc, t);
      if (t) { r.title = t.title; r.note = t.note; }
    }
    return true;
  }
  // While won time runs, r.index is the block that starts after it. Follow it through edits; never log anything.
  function syncWon(r: LiveRun, items: Item[], old: Item[], doc: Doc): boolean {
    if (r.curKey == null) return true;
    const end = () => { r.items = old; r.index = old.length; r.curKey = null; return true; };
    if (!items.length) return end();
    if (items.some((x) => x.key === r.curKey)) { r.index = locate(items, r.curKey, r.index); r.items = items; return true; }
    const after = old.slice(r.index + 1).find((x) => items.some((y) => y.key === x.key));
    if (!after) return end();
    const idx = locate(items, after.key, r.index);
    r.items = runSnap(doc, r, pinAfter(old[r.index]!, after.key, idx, false)); r.index = idx; r.curKey = after.key;
    return true;
  }

  // ─── Wins: finishing early, and time's up asking "done?" (docs/PRODUCT.md, "Finishing early") ───
  // A project step checked off mid-pomodoro: the pomodoro counts (short or not). The rest of it is won time, then the
  // break; or (roll) it carries on as bonus minutes on the next step. Bonus minutes add a pomodoro to that step once
  // they reach half of one: less than that is a head start, not a pomodoro (owner's call, Dec 2026: "you make a call").
  const bonusCounts = (r: LiveRun, atMs: number) => !!r.bonus && atMs - (r.bonusFrom || 0) >= c.S.settings.pomo * 30000;
  // The pomodoro is finished early and a line in minutes is next: it starts now as its own block, for its own minutes
  // (bonus minutes are for pomodoros, and no break comes before a block in minutes).
  function rollIntoMinutes(r: LiveRun, doc: Doc, n: Task) {
    c.S.pomoStreak = (c.S.pomoStreak || 0) + 1;
    Object.assign(r, { taskKey: n.key, lastKey: n.key, title: n.title, note: n.note, mins: choreMins(doc, n), rest: !!n.isBreak, won: null, bonus: false, toast: null, wonBranch: null,
      phase: 'running', pausedAt: null, segStart: c.now(), extra: 0 });
  }
  function projectEarly(r: LiveRun, doc: Doc, t: Task): Cue {
    const now = c.now(), left = remainingMs(), nth = winTally();
    // What checking it finished: compare with the page as if it were still open.
    const un = toggleChecks(doc.text, 'project', [t.line]);
    const before = doneBranches(un ? { ...doc, text: un.text } : doc);
    if (!r.bonus || bonusCounts(r, elapsedMs())) doc.progress[t.key] = (doc.progress[t.key] || 0) + 1;
    const branch = finishedBranch(doc, before, r.scope);
    r.wonBranch = branch || r.wonBranch || null; r.lastKey = t.key; r.toast = null;
    celebrateStep(doc, t.key, nth);
    const next = nextTask(doc, null, r.scope), whole = !next && !projectStats(doc, r.scope).open;
    const cue = branch || whole ? 'done' : 'win', mins = Math.round(left / 60000);
    // A block in minutes finished early just ends: no won time, no break (it wasn't a pomodoro).
    if (r.mins) { choreReady(r, t.key, branch); return cue; }
    if (left < 60000) { if (breakFollows(doc, { lastKey: t.key, scope: r.scope })) startBreakNow(); else { c.S.pomoStreak = (c.S.pomoStreak || 0) + 1; choreReady(r, t.key, branch); r.chore = 'pomo'; } return cue; }
    if (c.S.settings.earlyFinish === 'roll' && next && next.count == null) { rollIntoMinutes(r, doc, next); return cue; }
    if (c.S.settings.earlyFinish === 'roll' && next) {
      Object.assign(r, { taskKey: next.key, lastKey: next.key, title: next.title, note: next.note, bonus: true, bonusFrom: elapsedMs() });
      r.toast = { kind: 'roll', title: t.title, next: next.title, mins, ms: left, until: now + 9000 };
      return cue;
    }
    r.won = { kind: 'won', title: t.title, key: t.key, ms: left, mins, nth, next: next ? next.key : null };
    r.taskKey = null; r.bonus = false;
    return cue;
  }
  // The break, now (from won time, bonus minutes, or "Break now instead"). The pomodoro streak counts once.
  function startBreakNow(): boolean {
    const r = c.run; if (!r || r.kind !== 'project' || r.isBreak) return false;
    c.S.pomoStreak = (c.S.pomoStreak || 0) + 1;
    const doc = docById(r.docId);
    if (doc && r.taskKey && bonusCounts(r, elapsedMs())) doc.progress[r.taskKey] = (doc.progress[r.taskKey] || 0) + 1;
    r.branchDone = r.wonBranch || null; r.lastKey = r.taskKey || r.lastKey;
    Object.assign(r, { taskKey: null, won: null, bonus: false, toast: null, wonBranch: null, mins: null, isBreak: true, long: c.S.pomoStreak % c.S.settings.longEvery === 0,
      phase: 'running', pending: false, pausedAt: null, segStart: c.now(), extra: 0 });
    return true;
  }
  function breakNow(): boolean { if (!startBreakNow()) return false; fired('break', true); commit(); return true; }
  // Won time spent now: in a plan the next block starts (everything moves up); in a project, bonus minutes on the next step.
  function wonPrimary(): boolean {
    const r = c.run; if (!r || !r.won) return false;
    if (r.kind === 'project') {
      const won = r.won, doc = docById(r.docId), n = doc && won.next && projectTasks(doc).find((x) => x.key === won.next && isOpen(doc, x));
      if (!n) return breakNow();
      if (n.count == null) { rollIntoMinutes(r, doc, n); fired(n.isBreak ? 'break' : 'focus', true); commit(); return true; }
      if (r.phase === 'paused') { r.segStart += c.now() - r.pausedAt!; r.pausedAt = null; r.phase = 'running'; }
      Object.assign(r, { won: null, taskKey: n.key, lastKey: n.key, title: n.title, note: n.note, bonus: true, bonusFrom: elapsedMs() });
      fired('focus', true); commit(); return true;
    }
    const now = c.now();
    r.won = null; r.extra = 0; r.segStart = now; r.pausedAt = null; r.phase = 'running';
    if (r.index >= r.items.length) { r.phase = 'done'; r.finishedAt = now; fired('done', true); commit(); return true; }
    r.curKey = r.items[r.index]!.key; skipLead(r); // "Start it now" means now, not after a break
    fired(r.items[r.index]!.isBreak ? 'break' : 'focus', true); commit(); return true;
  }
  // Roll on, then "Take 8 min off instead": the minutes become a breather before the step that just started (run only).
  function takeBreather(): boolean {
    const r = c.run, t = r && r.toast; if (!r || !t || r.kind !== 'plan' || !isActive(r)) return false;
    r.toast = null; r.won = { kind: 'breather', title: 'A breather', ms: t.ms, mins: t.mins };
    r.segStart = c.now(); r.extra = 0; r.pausedAt = null; r.phase = 'running';
    fired('break', true); commit(); return true;
  }
  // The running step, checked off from anywhere (the card's ✓, ⌘D, Timer → Done): the text is the source of truth.
  function doneRun(): boolean {
    const r = c.run; if (!isActive(r) || r.won || segInfo()!.isBreak) return false;
    const doc = docById(r.docId), f = runTaskLine(r, doc); if (!doc || f < 0) return false;
    const m = toggleChecks(doc.text, doc.kind, [f]);
    if (!m || !parseLines(m.text, doc.kind)[f]!.done) return false;
    onDocText(doc, m.text); commit(); return true;
  }
  // Did the running line just get checked off? Then the timer reacts now, not after the usual 1.2s of quiet.
  function runLineChecked(doc: Doc): boolean {
    const r = c.run; if (!isActive(r) || r.won || r.docId !== doc.id) return false;
    const key = r.kind === 'plan' ? r.curKey : r.taskKey; if (!key) return false;
    const l = parseLines(doc.text, doc.kind).find((x) => x.type === 'task' && x.key === key);
    return !!(l && l.done);
  }
  // Steps checked off while running, per calendar day, across pages.
  function winTally(): number {
    const day = new Date(c.now()).toLocaleDateString('en-CA', { timeZone: c.host.timeZone });
    if (!c.S.wins || c.S.wins.day !== day) c.S.wins = { day, n: 0 };
    return ++c.S.wins.n;
  }
  // How long a plan step really took across the run (a "10 more min" adds to it). null when it never ran.
  // A block's time this run, kept on the page too (`doc.took`), so a checked line shows it across runs and restarts.
  // A new run's first entry for a line replaces what an earlier run left.
  function logTook(r: LiveRun, entry: LogEntry) {
    (r.log = r.log || []).push(entry);
    const d = docById(r.docId), e = tookOf(r.log, entry.key); if (!d || !e) return;
    (d.took = d.took || {})[entry.key] = { mins: Math.round(e.mins * 10) / 10, planned: Math.round(e.planned * 10) / 10 };
  }
  // "10 more min": the run goes back to that step for ten minutes; the rest of the plan waits, then carries on.
  function moreTime(doc: Doc, key: LineKey): boolean {
    const r = c.run; if (!r || r.docId !== doc.id || r.kind !== 'plan') return false;
    const items = runSnap(doc, r), i = items.findIndex((x) => x.key === key); if (i < 0) return false;
    Object.assign(r, { items, index: i, curKey: key, more: key, subKey: null, ask: null, won: null, toast: null, phase: 'running', pausedAt: null, finishedAt: null,
      segStart: c.now(), extra: (10 - items[i]!.mins) * 60000 });
    fired('focus', true); commit(); return true;
  }
  function clearAsk() { if (c.run) c.run!.ask = null; c.askView = null; }
  // Answer a line's "done?", whether or not the timer is asking about it right now. done checks it off (with the moment);
  // more plans one more pomodoro, or in a plan gives it 10 more minutes; later lets it be.
  function answerLine(docId: string, key: LineKey, act: 'done' | 'more' | 'later'): boolean {
    const doc = docById(docId), l = doc && parseLines(doc.text, doc.kind).find((x) => x.type === 'task' && x.key === key); if (!l) return false;
    const mine = askOpenOn(doc, key);
    if (act === 'later') { if (mine) clearAsk(); commit(); return true; }
    if (act === 'done') {
      if (l.done) return false;
      if (mine) clearAsk();
      const m = toggleChecks(doc.text, doc.kind, [l.line]), nth = winTally();
      fired('win', true); celebrateStep(doc, key, nth);
      if (m) onDocText(doc, m.text);
      commit(); return true;
    }
    if (doc.kind === 'plan') return canMoreTime(doc) && moreTime(doc, key);
    if (mine) clearAsk();
    bumpEstimate(doc.id, key); commit(); return true;
  }
  // A step that's had its time (a plan block that ran out, a project step at its estimate) but isn't checked: it asks.
  function isDue(doc: Doc, l: PLine | undefined): boolean {
    if (!l || !isTask(l) || l.done) return false;
    if (doc.kind === 'project') return isDueStep(doc, l);
    const P = planSchedule(doc), i = P.tasks.findIndex((x) => x.line === l.line);
    return i >= 0 && !l.isBreak && (P.finished || (P.live && i < P.idx)) && !!tookOf(c.run?.log, l.key);
  }
  return { tick, advance, arrive, holdsAt, restartPlan, startPomodoro, startTarget, targetIsRun, cmd, readyAction, readyPrimary, flushRunSync, syncRunFromDoc, breakNow, wonPrimary, takeBreather, doneRun, answerLine, isDue,
    upNextAfter, breakFollows, finishedBranch, previewBreak };
}
