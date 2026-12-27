// What the run is called and what it offers, in the shipped wording. Plain text: whoever draws it escapes it.
// Ported from "runEyebrow", "wonInfo" and "betweenInfo" in web/app.js.
import type { Doc } from "./types";
import type { Base, LiveRun } from "./ctx";
import type { Clock } from "./clock";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import { fmtDur, plural } from "./text";

const ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinal = (n: number) => ORD[n - 1] || `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

export interface WonInfo { eye: string; title: string; until: string; sub: string; primary: { label: string; short: string } | null; secondary: string | null }
export interface Between { head: string; mark: "done" | "b" | ""; sub: string; primary?: { act: "again" | "break" | "go"; key?: string; label: string }; secondary?: { act: "clear" | "skipBreak"; label: string } }

export type Words = ReturnType<typeof makeWords>;
export function makeWords(c: Base & Parse & Rollup & Clock & Plan) {
  const { docById, segInfo, planSeg, subOf, pomosBefore, nextTask, projectTasks, projectStats, isOpen, isDueStep, stepLeft, fmtTime, remainingMs, scopeTitle } = c;

  function runEyebrow(r: LiveRun): string {
    const doc = docById(r.docId), seg = segInfo();
    if (r.kind === "plan") {
      const sg = planSeg(r), it = r.items[r.index], k = subOf(r), size = sg?.long ? "Long" : "Short";
      if (sg && it) return sg.lead ? `${size} break · then ${it.title}` : sg.isBreak ? `${size} break · ${pomosBefore(it, k)} of ${it.count} done` : `Pomodoro ${pomosBefore(it, k) + 1} of ${it.count}`;
      return `${seg?.isBreak ? "Break" : "Focus"} · ${r.items[r.index + 1] ? `${r.index + 1} of ${r.items.length}` : "last block"}`;
    }
    if (seg?.isBreak) { if (r.branchDone) return `${r.branchDone} is done`; const n = doc && nextTask(doc, r.lastKey, r.scope); return n ? `Then ${n.title}` : "Then you are all done"; }
    if (r.mins) return r.rest ? `Break · ${fmtDur(r.mins)}` : `Focus · ${fmtDur(r.mins)}, no break after`;
    const task = doc && projectTasks(doc).find((x) => x.key === r.taskKey), n = doc ? doc.progress[r.taskKey!] || 0 : 0;
    return task ? `Pomodoro ${n + 1} of ${Math.max(task.count!, n + 1)}` : "Pomodoro";
  }
  // What the run says about the block: bonus minutes and ten more minutes explain themselves.
  const runSub = (r: LiveRun) => (r.bonus ? `A head start. Past ${Math.ceil(c.S.settings.pomo / 2)} min it counts as a pomodoro here.` : r.kind === "plan" && r.more && r.more === r.curKey ? "Ten more minutes. The rest of the plan waits." : "");

  // Won time: what you finished, the minutes counting down, and one way to spend them.
  function wonInfo(r: LiveRun): WonInfo {
    const w = r.won!, doc = docById(r.docId), end = c.now() + remainingMs(), paused = r.phase === "paused", breather = w.kind === "breather";
    const eye = breather ? `${w.mins} min off` : `${w.mins} min won${w.nth ? ` · ${ordinal(w.nth)} win today` : ""}`, title = breather ? "A breather" : `${w.title}, done.`;
    if (r.kind === "plan") {
      const nx = r.items[r.index];
      return { eye, title, until: paused ? "Paused" : `yours until ${fmtTime(end)}`,
        sub: nx ? (nx.lead ? `Then a ${fmtDur(nx.lead)} break, and ${nx.title} at ${fmtTime(end + nx.lead * 60000)}.` : `${nx.title} starts on its own at ${fmtTime(end)}.`) : "That was the last block. The time is yours.",
        primary: nx ? { label: `Start ${nx.title} now`, short: "Start now" } : null, secondary: null };
    }
    const nx = doc && w.next ? projectTasks(doc).find((x) => x.key === w.next && isOpen(doc, x)) : null, mins = !!nx && nx.count == null;
    return { eye, title, until: paused ? "Paused" : mins ? "yours" : "then your break", sub: "The pomodoro counts. The rest of it is yours.",
      primary: !nx ? null : mins ? { label: `Start ${nx.title} now`, short: "Start now" } : { label: `Use them on ${nx.title}`, short: "Use them" }, secondary: mins ? null : "Break now" };
  }

  // Between blocks: a break to start, the next pomodoro, a branch or the whole thing finished.
  function betweenInfo(r: LiveRun, doc: Doc | undefined): Between | null {
    if (r.phase === "done") {
      return { head: r.scope && doc ? `${scopeTitle(doc, r.scope)} is done` : "That's the plan. All done", mark: "done",
        sub: `${plural(r.items.length, "block")} and ${fmtDur(focusMins(r))} of focus, ${fmtTime(r.startedAt)} to ${fmtTime(r.finishedAt || c.now())}.${estimateLine(r)}`,
        primary: { act: "again", label: "Run it again" }, secondary: { act: "clear", label: "Clear" } };
    }
    if (r.phase !== "ready") return null;
    const last = doc && projectTasks(doc).find((x) => x.key === r.lastKey), d = last ? doc!.progress[last.key] || 0 : 0, clear = (label: string) => ({ act: "clear" as const, label });
    const head = r.branchDone ? `${r.branchDone} is done. All of it` : "Pomodoro done";
    if (r.pending) {
      return { head, mark: r.branchDone ? "done" : "b", sub: `${last ? `${last.title} is at ${d} of ${last.count}. ` : ""}${r.long ? c.S.settings.long : c.S.settings.short} minutes off?`,
        primary: { act: "break", label: `Start ${r.long ? "long" : "short"} break` }, secondary: { act: "skipBreak", label: "Skip" } };
    }
    const n = doc && nextTask(doc, r.lastKey, r.scope), st = doc && projectStats(doc, r.scope);
    // Nothing left to start, but the estimate isn't used up: the rest isn't split into steps yet.
    if (!n && doc && st && (st.gap || st.mgap)) return { head: "Nothing left to start", mark: "", sub: `${r.scope ? scopeTitle(doc, r.scope) : "This project"} has pomodoros you haven't split into steps. Add the next step, or check it off.`, secondary: clear("Clear") };
    // A step at its estimate but not checked isn't picked as the next step, and it isn't "done" either: it asks.
    const due = !n && doc ? projectTasks(doc).find((x) => isDueStep(doc, x)) : null;
    if (due) return { head: "Is it done?", mark: "", sub: `${due.title} has had the ${due.count != null ? "pomodoros" : "time"} you planned. Check it off, or plan one more.`, secondary: clear("Clear") };
    if (!n) return { head: r.scope && doc ? `${scopeTitle(doc, r.scope)} is done` : "The whole project is done", mark: "done", sub: "Every pomodoro is filled in.", secondary: clear("Clear") };
    const same = n.key === r.lastKey;
    return { head: r.branchDone ? head : same ? "Back to it?" : r.chore === "rest" ? "Break is over" : r.chore === "pomo" ? "Pomodoro done" : r.chore ? "Time’s up" : "Break is over", mark: r.branchDone ? "done" : "",
      sub: same ? `${n.title} has ${stepLeft(doc!, n)} left.` : !r.branchDone && last && !r.chore ? `${last.title} is done. Up next is ${n.title}.` : `Up next is ${n.title}.`,
      primary: { act: "go", key: n.key, label: `${same ? "Continue" : "Start"} · ${n.title}` }, secondary: clear("Later") };
  }
  // Minutes of focus a finished plan really had (from the log when there is one).
  function focusMins(r: LiveRun) {
    const brk = new Set(r.items.filter((x) => x.isBreak).map((x) => x.key));
    return r.log?.length ? r.log.filter((x) => !brk.has(x.key)).reduce((a, x) => a + x.mins - (x.breaks || 0), 0) : r.items.reduce((a, x) => a + (x.isBreak ? 0 : x.focus != null ? x.focus : x.mins), 0);
  }
  // Planned vs how long the blocks really took. Information, not judgement.
  function estimateLine(r: LiveRun) {
    const log = r.log || []; if (!log.length) return "";
    const planned = log.reduce((a, x) => a + (x.planned || 0), 0), took = log.reduce((a, x) => a + x.mins, 0);
    return Math.round(planned) === Math.round(took) ? " Right on your estimate." : ` Planned ${fmtDur(planned)} · took ${fmtDur(took)}.`;
  }
  return { runEyebrow, runSub, wonInfo, betweenInfo };
}
