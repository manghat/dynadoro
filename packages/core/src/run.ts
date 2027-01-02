// The run as something to show: a card, a pill, a tab title, and the list of what's coming for notifications.
// Ported from "runCardHTML", "popNowHTML", "betweenHTML" and "timeline" in web/app.js.
import type { ActionPart, PlanItem, RunView, TimelineEntry } from "./types";
import type { Base } from "./ctx";
import type { Clock } from "./clock";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import type { Timer } from "./timer";
import type { Words } from "./words";
import { fmtDur, plural } from "./text";

type Entry = TimelineEntry & { fx?: string | null };
const act = (cmd: ActionPart["cmd"], label: string, more?: Partial<ActionPart>): ActionPart => ({ k: "action", cmd, label, ...more });

export function makeRunView(c: Base & Parse & Rollup & Clock & Plan & Words & Timer) {
  const { docById, docName, isActive, segInfo, segTotal, remainingMs, fracDone, lastMinute, runTaskLine, fmtTime, nextTask, projectStats, doneBranches, scopeTitle, subOf, onLead, pomosBefore, cueOf,
    runEyebrow, runSub, wonInfo, betweenInfo, upNextAfter, breakFollows, finishedBranch, previewBreak } = c;

  function run(): RunView | null {
    const r = c.run; if (!r) return null;
    const doc = docById(r.docId), base = { docId: r.docId, docName: doc ? docName(doc) : "", phase: r.phase, line: runTaskLine(r, doc), path: [] as string[], note: "" };
    if (!isActive(r)) {
      const b = betweenInfo(r, doc), p = b?.primary, s = b?.secondary;
      const primary = !p ? null : p.act === "again" ? act({ do: "restartPlan", docId: r.docId }, p.label, { icon: "restart", primary: true })
        : p.act === "break" ? act({ do: "break" }, p.label, { icon: "play", primary: true, rest: true }) : act({ do: "startStep", docId: r.docId, key: p.key! }, p.label, { icon: "play", primary: true });
      const next = r.phase === "ready" && !r.pending && doc ? nextTask(doc, r.lastKey, r.scope) : null;
      return { ...base, line: next ? next.line : base.line, held: false, paused: false, isBreak: !!r.pending, won: false, lastMinute: false, eyebrow: "", title: b?.head || "", until: "", frac: r.phase === "done" ? 1 : 0, remainingMs: 0,
        primary, secondary: s ? [act(s.act === "skipBreak" ? { do: "skipBreak" } : { do: "end" }, s.label)] : [], next: b?.sub || "", ...(r.phase === "done" && b ? { summary: b.sub } : {}), toast: null };
    }
    const seg = segInfo()!, w = r.won ? wonInfo(r) : null, paused = r.phase === "paused", held = !!r.held, last = lastMinute(), left = remainingMs(), ends = fmtTime(c.now() + left);
    const secondary: ActionPart[] = [];
    if (w?.secondary) secondary.push(act({ do: "wonBreak" }, w.secondary));
    secondary.push(act({ do: "add5" }, last ? "+5 min" : "+5", { title: "Add 5 minutes" }));
    if (!held) secondary.push(act({ do: "restartBlock" }, "Restart", { icon: "restart", title: "Restart this block" }));
    secondary.push(act({ do: "end" }, "End", { title: "End the timer" }));
    if (!seg.isBreak) secondary.push(act({ do: "done" }, "Done", { icon: "check", title: "Done, check it off" }));
    secondary.push(act({ do: "skip" }, "Finish", { icon: "skip", title: "Finish this block" }));
    const toggle = act({ do: "toggle" }, held ? "Start" : paused ? "Resume" : "Pause", { icon: paused ? "play" : "pause", primary: true });
    if (w?.primary) secondary.unshift(toggle);
    const t = r.toast && r.toast.until > c.now() ? r.toast : null;
    return { ...base, held, paused, isBreak: seg.isBreak, won: !!w, lastMinute: last, title: seg.title, note: seg.note, path: seg.path, frac: fracDone(), remainingMs: left,
      eyebrow: w ? w.eye : last ? "1 min left · wrapping up?" : r.bonus ? "Bonus minutes" : runEyebrow(r),
      until: held ? "ready when you are" : w ? w.until : paused ? "Paused" : r.bonus ? "then your break" : `until ${ends}`,
      primary: w?.primary ? act({ do: "wonNext" }, w.primary.label, { icon: "play", primary: true, rest: true }) : toggle, secondary, next: nextUp(),
      toast: t && (r.kind === "plan" ? { text: `${t.title}, done. ${t.mins} min early, so everything moves up.`, action: act({ do: "breather" }, `Take ${t.mins} min off instead`), until: t.until }
        : { text: `${t.title}, done. ${t.mins} min early. Carrying on with ${t.next}.`, action: act({ do: "wonBreak" }, "Break now instead"), until: t.until }) };
  }
  // What comes after the running block, in a few words.
  function nextUp(): string {
    const r = c.run!, doc = docById(r.docId);
    if (r.won) return wonInfo(r).sub;
    if (runSub(r)) return runSub(r);
    if (r.kind === "plan") {
      const n = r.items[r.index + 1];
      return onLead(r) ? `Then ${r.items[r.index]!.title}` : n ? `Next ${n.title} · ${n.lead ? `after a ${fmtDur(n.lead)} break` : fmtDur(n.mins)}` : "Last block. Finish strong.";
    }
    if (r.mins) return r.rest ? "Then the next step" : "Then it asks if it’s done";
    if (!segInfo()!.isBreak) { const b = previewBreak(), n = upNextAfter(doc, r); return n && n.count == null ? `Then ${n.title}, no break` : `Then a ${b.long ? "long" : "short"} break · ${b.mins} min`; }
    const n = doc && nextTask(doc, r.lastKey, r.scope); return n ? `Then ${n.title}` : "Then you are all done";
  }

  // ─── What's coming, for whoever schedules sounds and notifications ───
  function timeline(): TimelineEntry[] {
    const r = c.run; if (!r || r.phase !== 'running') return [];
    const out: Entry[] = [];
    // When what starts next will be over, if it starts by itself: a break does, a focus block may wait for you (heldTimeline).
    const until = (rest: boolean, at: number) => (rest || c.S.settings.startNext === 'auto' ? ` until ${fmtTime(at)}` : '');
    const comma = (t: string) => t && `,${t}`, minsOf = (it: Pick<PlanItem, "segs" | "mins">) => (it.segs ? it.segs.reduce((a, sg) => a + sg.mins, 0) : it.mins);
    let end = c.now() + remainingMs(), start = end - segTotal();
    if (r.kind === 'plan') {
      // Won time (or a breather) first: when it runs out, the next block starts as it would have, with its own cue.
      if (r.won) {
        const nx = r.items[r.index], till = nx ? until(cueOf(nx) === 'break', end + (nx.lead || minsOf(nx)) * 60000) : '', what = r.won.kind === 'breather' ? 'The breather is over.' : 'Your won time is up.';
        out.push({ startAt: start, endAt: end, title: segInfo()!.title, isBreak: true, cue: nx ? cueOf(nx) : 'done', fx: nx && cueOf(nx) === 'focus' ? nx.title : null,
          nTitle: nx ? (nx.lead ? `Break${till} · then ${nx.title}` : `Up next: ${nx.title}${comma(till)}`) : 'Plan complete', nBody: nx ? (nx.lead ? `${what} ${fmtDur(nx.lead)} off, then ${nx.title}.` : `${what} ${till ? '' : `${nx.title}, `}${fmtDur(nx.mins)}.`) : `${what} That was the whole plan.` });
      }
      for (let i = r.index; i < r.items.length; i++) {
        const it = r.items[i]!;
        // A block in pomodoros: its parts before the last each get their own entry (a break starts, the next pomodoro starts).
        const k0 = i === r.index && !r.won ? subOf(r) : 0, parts = it.segs && r.more !== it.key ? it.segs!.length - k0 : 1;
        for (let j = 0; j < parts - 1; j++) {
          const k = k0 + j, sg = it.segs![k]!, nx = it.segs![k + 1]!;
          if (j > 0 || i > r.index || r.won) { start = end; end = start + sg.mins * 60000; }
          const till = until(nx.isBreak, end + (sg.lead ? minsOf(it) - sg.mins : nx.mins) * 60000);
          out.push({ startAt: start, endAt: end, title: sg.isBreak ? (sg.long ? 'Long break' : 'Short break') : it.title, isBreak: sg.isBreak, cue: nx.isBreak ? 'break' : 'focus', fx: nx.isBreak ? null : it.title,
            nTitle: nx.isBreak ? `Break${till} · ${it.title}` : `${sg.lead ? 'Up next:' : 'Back to'} ${it.title}${comma(till)}`,
            nBody: nx.isBreak ? `Pomodoro ${pomosBefore(it, k + 1)} of ${it.count} done. ${fmtDur(nx.mins)} off.` : `${sg.lead ? 'Break is over. ' : ''}Pomodoro ${pomosBefore(it, k + 1) + 1} of ${it.count}.` });
        }
        const lastMins = it.segs && r.more !== it.key ? it.segs![it.segs!.length - 1]!.mins : it.mins;
        if (parts > 1 || i > r.index || r.won) { start = end; end = start + lastMins * 60000; }
        const nx = r.items[i + 1], nl = nx && nx.lead ? nx.segs![0]! : null, till = nx ? until(cueOf(nx) === 'break', end + (nl ? nl.mins : minsOf(nx)) * 60000) : '', ends = !!(it.ends && it.ends.length);
        out.push({
          startAt: start, endAt: end, title: it.title, isBreak: it.isBreak,
          cue: nx ? cueOf(nx) : 'done', fx: nx && cueOf(nx) === 'focus' ? nx.title : null,
          // Finishing the last step of a branch is worth saying out loud. Time's up isn't done, so a focus block says so.
          nTitle: nx ? (ends ? `Time's up on ${it.ends![0]}` : nx.isBreak ? `Break${till}${nx.title === 'Break' && !nx.note ? '' : ` · ${nx.title}`}${nx.note ? ` (${nx.note})` : ''}` : nl ? `${nl.long ? 'Long' : 'Short'} break${till} · then ${nx.title}` : `Up next: ${nx.title}${comma(till)}`) : 'Plan complete',
          nBody: nx ? `${it.isBreak ? `${it.title} is over. ` : `Time's up on ${it.title}. `}${nx.isBreak ? `${fmtDur(nx.mins)} to recharge${ends ? comma(till) : ''}.` : nl ? `${fmtDur(nl.mins)} off${ends ? till : ''}, then ${nx.title}.` : ends || !till ? `Up next: ${nx.title}, ${fmtDur(nx.mins)}${comma(till)}.` : `${fmtDur(nx.mins)}.`}` : `All ${plural(r.items.length, 'block')} done. Nice work.`,
        });
      }
    } else if (!r.isBreak && r.mins) {
      const doc = docById(r.docId), after = doc && r.taskKey ? { ...doc, progress: { ...doc.progress, [r.taskKey!]: (doc.progress[r.taskKey!] || 0) + r.mins! } } : null;
      const last = !!after && !nextTask(after, null, r.scope) && !projectStats(after, r.scope).open;
      out.push({ startAt: start, endAt: end, title: r.title || '', isBreak: !!r.rest, cue: last ? 'done' : r.rest ? 'focus' : 'break', nTitle: r.rest ? `${r.title} is over` : `Time's up on ${r.title}`, nBody: r.rest ? 'Ready for the next step?' : 'Is it done?' });
    } else if (!r.isBreak && (r.won || r.bonus)) {
      // The pomodoro already counted; what's left is yours (won time) or a head start (bonus minutes), then the break.
      const b = previewBreak(), d = docById(r.docId), brk = breakFollows(d, { lastKey: r.taskKey || r.lastKey, scope: r.scope });
      out.push({ startAt: start, endAt: end, title: segInfo()!.title, isBreak: !!r.won, cue: 'break',
        nTitle: r.won ? 'Your won time is up' : 'Bonus minutes are up', nBody: !brk ? 'Ready for the next step?' : c.S.settings.autoBreak ? `${b.title}, ${b.mins} min,${until(true, end + b.mins * 60000)}.` : 'Time for a break.' });
      if (c.S.settings.autoBreak && brk) out.push({ startAt: end, endAt: end + b.mins * 60000, title: b.title, isBreak: true, cue: 'focus', nTitle: 'Break is over', nBody: 'Ready for the next pomodoro?' });
    } else if (!r.isBreak) {
      const doc = docById(r.docId), b = previewBreak();
      const d = doc ? (doc.progress[r.taskKey!] || 0) + 1 : 1;
      // What this pomodoro will finish: the project (or zoomed branch), or a branch inside it.
      let last = false, branch: string | null = null;
      if (doc && r.taskKey) {
        const after = { ...doc, progress: { ...doc.progress, [r.taskKey!]: d } };
        last = !nextTask(after, null, r.scope) && !projectStats(after, r.scope).open;
        branch = finishedBranch(after, doneBranches(doc), r.scope);
      }
      const brk = !doc || !r.taskKey || breakFollows({ ...doc, progress: { ...doc.progress, [r.taskKey!]: d } }, { lastKey: r.taskKey, scope: r.scope });
      out.push({ startAt: start, endAt: end, title: r.title || '', isBreak: false, cue: last || branch ? 'done' : 'break',
        nTitle: last ? (r.scope ? `${scopeTitle(doc!, r.scope)} is done` : 'Project complete') : branch ? `${branch} is done` : 'Pomodoro complete',
        nBody: `${r.title}: ${d} done. ${!brk ? 'No break: up next is a block in minutes.' : c.S.settings.autoBreak ? `${b.title}, ${b.mins} min,${until(true, end + b.mins * 60000)}.` : 'Time for a break.'}` });
      if (c.S.settings.autoBreak && brk) out.push({ startAt: end, endAt: end + b.mins * 60000, title: b.title, isBreak: true, cue: 'focus', nTitle: 'Break is over', nBody: 'Ready for the next pomodoro?' });
    } else {
      out.push({ startAt: start, endAt: end, title: segInfo()!.title, isBreak: true, cue: 'focus', nTitle: 'Break is over', nBody: 'Ready for the next pomodoro?' });
    }
    return heldTimeline(out);
  }
  // Intentional starts. `fx` names the focus block an entry's end would start. Always asking, the timeline stops there:
  // that end says the block is waiting. Starting when present, the entry says so (holdAway) and whoever plays it checks.
  function heldTimeline(out: Entry[]): TimelineEntry[] {
    const m = c.S.settings.startNext || 'ask', res: Entry[] = [];
    for (const e of out) {
      const fx = e.fx; delete e.fx; res.push(e);
      if (!fx) continue;
      if (m === 'away') { e.holdAway = true; continue; }
      if (m !== 'ask') continue;
      Object.assign(e, { cue: 'warn', nTitle: `Ready when you are: ${fx}`, nBody: `${e.isBreak ? `${e.title} is over. ` : `Time's up on ${e.title}. `}${fx} waits for you to start it.` });
      break;
    }
    return res;
  }
  return { runView: run, timeline };
}
