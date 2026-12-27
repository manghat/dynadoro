// What a `?` line says. Ported from "answerQ" in web/app.js.
import type { Doc, LineKey } from "./types";
import type { Base } from "./ctx";
import type { Clock } from "./clock";
import type { Parse } from "./parse";
import type { Plan, Schedule } from "./plan";
import type { Rollup } from "./rollup";
import { fmtDur, plural } from "./text";

export interface Answer { text: string; title?: string; cls?: "a-hint" }

export type Answers = ReturnType<typeof makeAnswers>;
export function makeAnswers(c: Base & Parse & Rollup & Clock & Plan) {
  const { parseLines, scopeRange, inRange, planSchedule, stepEnd, shownAt, fmtTime, tookOf, projectStats, projectRunMins, fmtUWords, fmtP, wholeP, pageFrac, nextTask, isTask } = c;

  // "6 pomodoros + 15m": a project's two kinds of size, each in its own unit.
  function pomoMins(p: number, m: number) {
    m = Math.round(m || 0);
    return !m ? plural(p, "pomodoro") : !p ? fmtDur(m) : `${plural(p, "pomodoro")} + ${fmtDur(m)}`;
  }
  // Questions answer for the branch they sit in (scope = parent line's key); top-level ones for the page.
  // `P`: the plan's schedule, when the caller already has it (one page of rows answers every ? line from one).
  function answerQ(q: string, doc: Doc, scope: LineKey | null = null, P?: Schedule | null): Answer {
    const hint: Answer = { text: doc.kind === "plan" ? "ask finish · left · focus · breaks · next · wins" : "ask left · days · done · next · wins", cls: "a-hint" };
    if (!q) return hint;
    if (/win|saved|early/.test(q)) return { text: winsAnswer(doc, scope) };
    return (doc.kind === "plan" ? planAnswer(q, doc, scope, P || planSchedule(doc)) : projectAnswer(q, doc, scope)) || hint;
  }
  function planAnswer(q: string, doc: Doc, scope: LineKey | null, P: Schedule): Answer | null {
    const L = parseLines(doc.text, "plan"), rg = scope ? scopeRange(L, scope) : null;
    const pick = P.tasks.map((x, i) => ({ x, i })).filter(({ x }) => !rg || inRange(rg, x.line));
    if (!pick.length) return { text: "no blocks yet", cls: "a-hint" };
    const left = pick.filter(({ i }) => !P.live || i >= P.idx);
    const total = pick.reduce((a, { x }) => a + x.mins, 0), focus = pick.reduce((a, { x }) => a + x.focus, 0), endT = left.length ? stepEnd(P, left[left.length - 1]!.i) : c.now();
    if (/finish|end|done|when|until/.test(q)) return { text: left.length ? `${P.live ? "" : "if you start now, "}${fmtTime(endT)}` : "done" };
    if (/left|remain/.test(q)) return { text: P.live ? `${fmtDur(Math.max(0, Math.ceil((endT - c.now()) / 60000)))} left` : `${fmtDur(total)} planned` };
    if (/focus|work/.test(q)) return { text: `${fmtDur(focus)} of focus` };
    if (/break|rest/.test(q)) return { text: total - focus ? `${fmtDur(total - focus)} of breaks` : "no breaks planned", title: pick.some(({ x }) => x.segs) ? "The break lines, and the breaks between pomodoros." : "" };
    if (/total|plan|long|length|duration/.test(q)) return { text: `${fmtDur(total)} · ${plural(pick.length, "block")}` };
    // (Past the last block, in its won time, nothing is running. The shipped app throws here.)
    if (/now|current/.test(q)) return { text: (P.live && P.tasks[P.idx]?.title) || "not running" };
    if (/next/.test(q)) { const n = pick.find(({ i }) => i > (P.live ? P.idx : -1)); return { text: n ? `${n.x.title} at ${fmtTime(shownAt(P, n.i))}` : "nothing after this" }; }
    return null;
  }
  function projectAnswer(q: string, doc: Doc, scope: LineKey | null): Answer | null {
    const st = projectStats(doc, scope), pomo = c.S.settings.pomo;
    if (!st.any) return { text: "no tasks yet", cls: "a-hint" };
    // A time that includes breaks says so, and so does one that's only focus (docs/MODES.md, "Say when time includes breaks").
    const withBreaks = projectRunMins(doc, scope), focusLeft = st.fleft;
    if (/day/.test(q)) return { text: st.open ? `${plural(Math.ceil((st.left + st.mleft / pomo) / 8), "day")} at 8 a day` : "all done" };
    if (/left|remain/.test(q)) {
      if (!st.open) return { text: "all done" };
      const spare = st.gap || st.mgap ? `, ${pomoMins(st.gap, st.mgap)} of it not split into steps yet` : "";
      return { text: `${fmtUWords(st.fleft, "p")}${st.fspare ? ` (${fmtP(st.fspare, wholeP(st.fleft))} spare)` : ""} · ${fmtDur(withBreaks)} with breaks`,
        title: `${pomoMins(st.left, st.mleft)} left${spare}. That's ${fmtDur(focusLeft)} of focus, or ${fmtDur(withBreaks)} with the breaks between pomodoros.` };
    }
    if (/done|progress|complete/.test(q)) return { text: `${pageFrac(st).join(" of ")}${st.over ? ` · ${st.over} over` : ""}` };
    if (/total|plan|estimate/.test(q)) return { text: `${fmtUWords(st.f, "p")} · ${fmtDur(st.f)} of focus`, title: "Focus time only. The breaks between pomodoros come on top." };
    if (/focus|hour|time/.test(q)) return { text: `${fmtDur(focusLeft)} of focus left`, title: `Focus time only. With the breaks between pomodoros it's ${fmtDur(withBreaks)}.` };
    if (/finish|when|end/.test(q)) {
      const at = fmtTime(c.now() + withBreaks * 60000);
      return st.open ? { text: `${at}, with breaks, if nonstop`, title: `If you start now and work straight through, breaks between pomodoros included, you finish at ${at} today.` } : { text: "all done" };
    }
    if (/next/.test(q)) { const n = nextTask(doc, null, scope); return { text: n ? n.title : st.open ? "no step planned yet" : "all done" }; }
    return null;
  }
  // `? wins` (also saved, early): what you've checked off, and the time it left you. Plans read the run's log,
  // projects their checked steps; both answer for the branch the question sits in.
  function winsAnswer(doc: Doc, scope: LineKey | null): string {
    const L = parseLines(doc.text, doc.kind), rg = scopeRange(L, scope) || scopeRange(L, null);
    const steps = L.filter(isTask).filter((l) => l.done && inRange(rg, l.line));
    if (doc.kind === "plan") {
      const r = c.run, log = r && r.docId === doc.id && r.kind === "plan" ? r.log : null;
      const ran = steps.map((l) => tookOf(log, l.key)).filter((e) => e != null);
      if (!ran.length) return "none yet today";
      const early = Math.round(ran.reduce((a, e) => a + Math.max(0, e.planned - e.mins), 0));
      return `${ran.length} done${early >= 1 ? ` · ${fmtDur(early)} early` : ""}`;
    }
    if (!steps.length) return "none yet";
    const under = steps.reduce((a, l) => a + (l.count != null ? Math.max(0, l.count - (doc.progress[l.key] || 0)) : 0), 0);
    return `${steps.length} done${under ? ` · ${plural(under, "pomodoro")} under` : ""}`;
  }
  return { answerQ };
}
