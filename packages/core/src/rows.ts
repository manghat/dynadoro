// What each line "means" right now: the parts of its answer, and how the line is drawn. Ported from "The run, on its line"
// in web/app.js, which wrote the same things as HTML. Titles leave out key hints: the UI knows the keys that work here.
import type { ActionPart, Ask, Command, Doc, LineKey, Row, RowPart, Tone } from "./types";
import type { Base, LiveRun, LogEntry, PLine, RollNode, Task } from "./ctx";
import type { Answer, Answers } from "./answers";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan, Schedule } from "./plan";
import type { Rollup } from "./rollup";
import type { Words } from "./words";
import { Days } from "./dates";
import { fmtDur, plural } from "./text";

const text = (t: string, tone: Tone, more?: { rest?: boolean; title?: string }): RowPart => ({ k: "text", text: t, tone, ...more });
const dur = (t: string, rest?: boolean): RowPart => text(t, "dur", rest ? { rest } : undefined);
const action = (cmd: Command, label: string, title: string, more?: Partial<ActionPart>): ActionPart => ({ k: "action", cmd, label, title, ...more });
const OK = text("✓", "ok");
const row = (parts: RowPart[], cls = "", band: Row["band"] = ""): Row => ({ parts, cls, band });

interface Host { kind: "break" | "won" | "pending" | "ready"; key?: LineKey | null; next?: Task | null }

export function makeRows(c: Base & Parse & Rollup & Clock & Plan & Links & Answers & Pages & Words) {
  const { parseLines, parse, rollup, planSchedule, answerQ, parentKey, timeParts, fmtTime, shownAt, stepEnd, isActive, segInfo, remainingMs, segTail, planSeg, subOf, pomosBefore, tookOf, activeAsk, askOpenOn, canMoreTime,
    aboveRun, nextTask, projectTasks, isOpen, isTask, fmtU, fmtUWords, fracU, lastMinute, docById, docName, linkedStep, isLater, plannedSteps, stepId, runEyebrow, runSub, wonInfo } = c;

  // ─── The run ───
  // The controls beside the countdown. `lead` goes first (a break's "Start now").
  function controls(r: LiveRun, lead?: ActionPart): RowPart {
    const paused = r.phase === "paused", last = lastMinute(), actions: ActionPart[] = lead ? [lead] : [];
    actions.push(action({ do: "end" }, "End", "End the timer"), action({ do: "restartBlock" }, "Restart", "Restart this block", { icon: "restart" }), action({ do: "add5" }, last ? "+5 min" : "+5", "Add 5 minutes"));
    if (!segInfo()!.isBreak && !r.won) actions.push(action({ do: "done" }, "Done", "Done, check it off", { icon: "check" }));
    actions.push(action({ do: "skip" }, "Finish", "Finish this block", { icon: "skip" }),
      action({ do: "toggle" }, paused ? "Resume" : "Pause", paused ? "Resume" : "Pause", { icon: paused ? "play" : "pause", primary: true }));
    return { k: "controls", paused, lastMinute: last, actions };
  }
  // The countdown. Its title says what the block is and when it ends; a click turns focus mode on or off.
  function countdown(r: LiveRun, rest: boolean, suffix = "", prefix = ""): RowPart {
    const eye = lastMinute() ? "1 min left, wrapping up?" : r.bonus ? "Bonus minutes" : runEyebrow(r), sub = runSub(r);
    return { k: "clock", prefix, suffix, rest, title: `${eye}${r.phase === "paused" ? " · paused" : ` · until ${fmtTime(c.now() + remainingMs())}`}${sub ? `. ${sub}` : ""}. Click for focus mode` };
  }
  const paused = (r: LiveRun) => (r.phase === "paused" ? " paused" : "");
  // A plan block waiting at its start (Intentional starts): it waited because you were away, or because you asked it to.
  function heldRow(r: LiveRun): Row {
    const h = r.held!, why = h.away ? "You stepped away, so it waited for you" : "Next blocks wait for you (Settings → Timer)";
    return row([text(c.now() - h.at > 90000 ? `waiting since ${fmtTime(h.at)}` : "ready when you are", "wait", { title: why }), action({ do: "toggle" }, "Start", "Start it now", { icon: "play", primary: true })], "now held", "held");
  }
  // Won time: mint, counting down on the line it runs before, with the way to spend it now.
  function wonRow(r: LiveRun): Row {
    const w = wonInfo(r), parts: RowPart[] = [];
    if (w.secondary) parts.push(action({ do: "wonBreak" }, w.secondary, ""));
    if (w.primary) parts.push(action({ do: "wonNext" }, w.primary.short, w.primary.label, { icon: "play", primary: true, rest: true }));
    parts.push({ k: "clock", suffix: " won", rest: true, title: `${w.eye}, ${w.until}` });
    return row(parts, "now won", "now b");
  }
  // Which project step carries the run between pomodoros: the break counts down on the step it leads to, won time on
  // the step it can be spent on, "Start" on the step that's next, and "take a break" on the step just worked on.
  function projHost(doc: Doc): Host | null {
    const r = c.run; if (!r || r.docId !== doc.id || r.kind !== "project") return null;
    if (isActive(r) && r.isBreak) { const n = nextTask(doc, r.lastKey, r.scope); return { kind: "break", key: n ? n.key : r.lastKey, next: n }; }
    if (isActive(r) && r.won && !r.taskKey) { const w = r.won, n = w.next && projectTasks(doc).find((x) => x.key === w.next && isOpen(doc, x)); return { kind: "won", key: n ? n.key : r.lastKey }; }
    if (r.phase !== "ready") return null;
    if (r.pending) return { kind: "pending", key: r.lastKey };
    const n = nextTask(doc, r.lastKey, r.scope); return n ? { kind: "ready", key: n.key, next: n } : null;
  }
  function runOnLine(doc: Doc, l: Task, host: Host | null): Row | null {
    if (!host || host.key !== l.key) return null;
    const r = c.run!, n = host.next;
    if (host.kind === "break") {
      const now = n ? action({ do: "startStep", docId: doc.id, key: n.key }, "Start now", `End the break and start ${n.title} now`, { icon: "play", primary: true }) : undefined;
      return row([controls(r, now), countdown(r, true, "", r.long ? "long break " : "break ")], "now" + paused(r), "now b");
    }
    if (host.kind === "won") return wonRow(r);
    if (host.kind === "pending") {
      const mins = r.long ? c.S.settings.long : c.S.settings.short;
      return row([action({ do: "skipBreak" }, "skip", "Skip the break"), action({ do: "break" }, `${mins} min break`, `Take a ${r.long ? "long" : "short"} break`, { icon: "play", primary: true, rest: true })], "now held", "held b");
    }
    const same = n!.key === r.lastKey, count = l.count != null ? `${doc.progress[l.key] || 0}/${l.count}` : fmtDur(l.mins);
    const why = r.branchDone ? `${r.branchDone} is done` : same ? "back to it?" : r.chore === "pomo" ? "pomodoro done" : r.chore && r.chore !== "rest" ? "up next" : "break’s over";
    return row([text(why, "wait"), action({ do: "startStep", docId: doc.id, key: n!.key }, same ? "Continue" : "Start", `Start ${n!.title}`, { icon: "play", primary: true }), dur(count)], "now held", "held");
  }

  // ─── Pieces of a row ───
  const playHere = (doc: Doc, l: PLine, title: string) => action({ do: "start", docId: doc.id, line: l.line }, `Start ${l.title}`, title, { icon: "play" });
  const playStep = (doc: Doc, l: PLine, title: string) => action({ do: "startStep", docId: doc.id, key: l.key }, `Start ${l.title}`, title, { icon: "play" });
  const split = (doc: Doc, l: PLine) => action({ do: "split", docId: doc.id, line: l.line }, "split", "Big steps are easier to start in pieces. Opens a line under it");
  // A due line's answer: "done?" at rest, its answers beside it. While the timer asks, they're already out (`open`).
  function askPill(doc: Doc, l: Task): RowPart {
    // A project step in minutes answers like a plan block ("+10 min" raises it), but it can always have more.
    const open = askOpenOn(doc, l.key), plan = doc.kind === "plan", mins = plan || l.count == null;
    const answer = (how: "done" | "more" | "later", label: string, title: string, more?: Partial<ActionPart>) => action({ do: "answer", docId: doc.id, key: l.key, with: how }, label, title, more);
    const actions = [answer("done", "✓ done", "Done, check it off", { primary: true })];
    if (!plan || canMoreTime(doc)) actions.push(answer("more", mins ? "+10 min" : "+1", plan ? "Not yet: ten more minutes on it now" : mins ? "Not yet: plan ten more minutes" : "Not yet: plan one more pomodoro"));
    if (open) actions.push(answer("later", "later", "Ask me later"));
    return { k: "ask", key: l.key, open, label: open && mins ? "time's up" : "done?", title: mins ? "Time's up. Is it done?" : "That was the last pomodoro you planned. Is it done?", actions };
  }
  // Next to a parent with its own number: how its steps compare. Over is gold (information, not failure);
  // the part not broken down yet is quiet, and tapping it opens a line for the next step at the end of the branch.
  function sizeNote(doc: Doc, l: PLine, g: RollNode): RowPart[] {
    if (!l.budget || l.done) return [];
    const w = (x: number) => fmtUWords(x, g.u), v = (x: number) => fmtU(x, g.u, true);
    if (g.fover) return [text(`${v(g.fover)} over`, "over", { title: `You estimated ${w(g.fb)}. The steps add up to ${w(g.fk)}, ${w(g.fover)} more.` })];
    if (g.fgap) return [action({ do: "split", docId: doc.id, line: l.line, atEnd: true }, `${v(g.fgap)} spare`, `You estimated ${w(g.fb)}. The steps so far add up to ${w(g.fk)}, so ${w(g.fgap)} isn't split into steps yet${doc.kind === "plan" ? " (only steps run)" : ""}. Click to add a step.`)];
    return [];
  }
  // A goal with nothing runnable under it yet quietly asks for a first step.
  function wantsStep(L: PLine[], l: PLine) {
    if (!l.kids || (l.type !== "note" && l.type !== "comment")) return false;
    for (let a = l.parent; a >= 0; a = L[a]!.parent) if (L[a]!.type === "task") return false;
    return true;
  }

  // ─── A plan ───
  function planRow(doc: Doc, l: Task, i: number | undefined, P: Schedule, log: LogEntry[]): Row {
    const r = c.run, now = P.live && !P.won && i === P.idx;
    if (l.done) return doneRow(doc, l, log);
    const due = i != null && dueRow(doc, l, i, P, log); if (due) return due;
    if (i == null) {
      // Above where the run started: untouched, and you can still start there.
      if ((P.live || P.finished) && aboveRun(doc, l)) return row([playHere(doc, l, "Start the plan here"), dur(fmtDur(l.mins), l.isBreak)]);
      return row([dur(fmtDur(l.mins), l.isBreak)], "oos");
    }
    const x = P.tasks[i]!;
    if (P.live && i < P.idx) {
      const e = log[i]?.key === x.key ? log[i] : log.find((y) => y.key === x.key), m = e ? e.mins : null, diff = m != null && Math.round(m) !== Math.round(l.mins);
      return row([...planDots(i, P), OK, text(fmtDur(m != null ? m : l.mins), diff && m > l.mins ? "over" : "dur", diff ? { title: `Planned ${fmtDur(l.mins)}` } : undefined)], "done");
    }
    if (now && r!.held) return heldRow(r!);
    if (now) {
      const rest = !!planSeg(r)?.isBreak || l.isBreak; // the break between a line's pomodoros reads as a break
      return row([...planDots(i, P), controls(r!), countdown(r!, rest, " left")], "now" + paused(r!), rest ? "now b" : "now");
    }
    // Won time runs before the block it's ahead of: its countdown and "start now" sit on that block's line.
    if (P.live && P.won && i === P.idx) return wonRow(r!);
    return row([...(!l.isBreak && l.mins > 4 * c.S.settings.pomo ? [split(doc, l)] : []), playHere(doc, l, P.live ? "Start this block now" : "Start the plan here"),
      text(timeParts(shownAt(P, i)).clock, "time", x.lead ? { title: `After a ${fmtDur(x.lead)} break between pomodoros` } : undefined), ...planDots(i, P), dur(fmtDur(x.mins - x.lead), l.isBreak)]);
  }
  function planGroupRow(doc: Doc, l: PLine, g: RollNode, P: Schedule): Row {
    const mine = P.tasks.map((x, i) => (x.line > l.line && x.line <= l.end ? i : -1)).filter((i) => i >= 0), left = mine.filter((i) => !P.live || i >= P.idx);
    if (!g.open || (mine.length && !left.length)) return row([OK, dur(fmtDur(g.size))], "group done");
    if (!mine.length) return row([...sizeNote(doc, l, g), dur(fmtDur(g.mins))], "group");
    const live = P.live && !P.won && mine.includes(P.idx);
    // Not started yet, the branch starts when its first block's focus does (a break before it isn't the branch's).
    const rest = left.reduce((a, i) => a + (P.live && !P.won && i === P.idx ? remainingMs() / 60000 + segTail(c.run!) : P.tasks[i]!.mins), 0) - (live ? 0 : P.tasks[left[0]!]!.lead || 0);
    return row([text(live ? `until ${timeParts(stepEnd(P, left[left.length - 1]!)).clock}` : timeParts(shownAt(P, left[0]!)).clock, "time"), ...(live ? [] : sizeNote(doc, l, g)), dur(fmtDur(live ? Math.ceil(rest) : rest))], "group" + (live ? " live" : ""));
  }
  // A plan step checked off: how long it really took, and in mint how early it finished.
  function doneRow(doc: Doc, l: Task, log: LogEntry[]): Row {
    const e = tookOf(log, l.key) || (doc.took && doc.took[l.key]);
    if (!e) return row([OK, dur(fmtDur(l.mins))], "done");
    const early = Math.round(e.planned - e.mins), over = Math.round(e.mins) > Math.round(e.planned);
    return row([...(early >= 1 ? [text(`${fmtDur(early)} early`, "early")] : []), OK, text(fmtDur(e.mins), over ? "over" : "dur", { title: `Planned ${fmtDur(l.mins)}` })], "done");
  }
  // A plan line in pomodoros shows its pomodoros as dots, filled as this run gets through them (not saved: a plan resets).
  function planDots(i: number, P: Schedule): RowPart[] {
    const x = P.tasks[i]; if (!x || !x.segs) return [];
    const r = c.run, live = P.live && !P.won && i === P.idx, sg = live ? planSeg(r) : null, count = x.count!;
    const done = P.live && i < P.idx ? count : live ? pomosBefore(x, subOf(r!)) : 0;
    return [{ k: "dots", dots: Array.from({ length: count }, (_, k) => (k < done ? "on" : sg && !sg.isBreak && k === done ? "cur" : "off")),
      title: `${plural(count, "pomodoro")}: ${fmtDur(x.focus)} of focus, ${fmtDur(x.mins - x.lead - x.focus)} of breaks between them${x.lead ? `, after a ${fmtDur(x.lead)} break before it` : ""}` }];
  }
  // A focus block whose time ran out and isn't checked: amber "time's up" while the timer asks, then a "done?" chip.
  function dueRow(doc: Doc, l: Task, i: number, P: Schedule, log: LogEntry[]): Row | null {
    if (l.isBreak || !(P.finished || (P.live && i < P.idx))) return null;
    const e = tookOf(log, l.key); if (!e) return null;
    const open = askOpenOn(doc, l.key);
    return row([askPill(doc, l), text(fmtDur(e.mins), "due")], "due" + (open ? " asking" : ""), open ? "ask" : "");
  }

  // ─── A project ───
  // A branch: done / size in its own unit (docs/MODES.md, Decided 5), whatever its steps are written in.
  function projectGroupRow(doc: Doc, l: PLine, g: RollNode): Row {
    if (!g.f) return row(g.open ? [] : [OK], "group" + (g.open ? "" : " done")); // only rest blocks
    const [done, size] = fracU(g);
    if (g.open) return row([...sizeNote(doc, l, g), { k: "bar", frac: g.fc / g.f }, dur(`${done}/${size}`)], "group");
    const [logged] = fracU({ ...g, fc: g.fl });
    return row([OK, text(`${logged}/${size}`, g.fl > g.f ? "over" : "dur", { title: `${fmtUWords(g.fl, g.u)} logged for ${fmtUWords(g.f, g.u)} planned` })], "group done");
  }
  // A step that's complete: checked off (with what it had left over, in mint), or at its estimate and asking.
  function doneTail(doc: Doc, l: Task, d: number): RowPart[] {
    const n = l.count == null ? fmtDur(l.mins) : `${d}/${l.count}`;
    if (!l.done) return [askPill(doc, l), text(n, "due")];
    const under = l.count == null ? 0 : Math.max(0, l.count - d);
    return [...(under ? [text(`${under} under`, "early", { title: "Finished under the estimate" })] : []), text(`${n} ✓`, "ok")];
  }
  function stepRow(doc: Doc, l: Task, working: boolean, next: boolean): Row {
    const r = c.run, d = doc.progress[l.key] || 0, complete = !isOpen(doc, l), asking = complete && !l.done && askOpenOn(doc, l.key), parts: RowPart[] = [];
    if (l.count != null) {
      if (!complete && !working && l.count > 4) parts.push(split(doc, l));
      const count = l.count, n = Math.max(count, d + (working ? 1 : 0));
      parts.push({ k: "dots", key: l.key, add: !l.done, dots: Array.from({ length: n }, (_, k) => (k < d ? (k >= count ? "over" : "on") : working && k === d ? "cur" : l.done ? "under" : "off")) });
    }
    if (working) parts.push(controls(r!), countdown(r!, l.count == null && l.isBreak));
    else if (complete) parts.push(...(l.count == null && l.isBreak ? [text(`${fmtDur(l.mins)} ✓`, "ok")] : doneTail(doc, l, d)));
    // No dots on a step written in minutes: it isn't pomodoros.
    else if (l.count == null) parts.push(playStep(doc, l, `Start ${fmtDur(Math.max(1, l.mins - d))} on this (${l.isBreak ? "a rest" : "a block, not a pomodoro"})`), dur(`${d ? `${fmtDur(d)}/` : ""}${fmtDur(l.mins)}`, l.isBreak));
    else parts.push(playStep(doc, l, "Start a pomodoro on this"), dur(`${d}/${l.count}`));
    const over = l.done || (l.count == null && l.isBreak);
    // The shipped app doesn't mark a paused step in minutes as paused (its controls are); kept as it is.
    return row(parts, (working ? "now" : complete ? (over ? "done" : "due") : "") + (asking ? " asking" : "") + (next ? " next" : "") + (working && l.count != null ? paused(r!) : ""),
      working ? (l.count == null && l.isBreak ? "now b" : "now") : asking ? "ask" : "");
  }

  function baseRows(doc: Doc, L: PLine[]): (Row | undefined)[] {
    const R = rollup(doc, L), r = c.run, here = !!r && r.docId === doc.id, out: (Row | undefined)[] = Array.from({ length: L.length });
    const P = doc.kind === "plan" ? planSchedule(doc) : null, pos = new Map(P?.tasks.map((x, i) => [x.line, i]));
    const log = here && r.kind === "plan" && r.log ? r.log : [];
    const liveKey = here && r.kind === "project" && !r.isBreak && isActive(r) ? r.taskKey : null, host = P ? null : projHost(doc);
    const next = !P && !liveKey ? nextTask(doc, here ? r.lastKey : null, doc.zoom) : null;
    for (const l of L) {
      if (l.type === "q") { const w = c.dates.answer(l.q || "", doc, l.line), a: Answer = w ? { text: w } : answerQ(l.q || "", doc, parentKey(L, l), P); out[l.line] = row([text(a.text, a.cls ? "hint" : "question", a.title ? { title: a.title } : undefined)], a.cls); }
      else if (wantsStep(L, l)) out[l.line] = row([text("first step?", "hint")], "step-hint");
      else if (l.type === "group") out[l.line] = P ? planGroupRow(doc, l, R.get(l.line)!, P) : projectGroupRow(doc, l, R.get(l.line)!);
      else if (isTask(l)) out[l.line] = P ? planRow(doc, l, pos.get(l.line), P, log) : runOnLine(doc, l, host) || stepRow(doc, l, liveKey === l.key, next?.line === l.line);
    }
    return out;
  }
  // Where each project step is planned: "today 9:00", "tomorrow", "someday".
  function planMarks(doc: Doc, L: PLine[], out: (Row | undefined)[]) {
    const planned = doc.kind === "project" ? plannedSteps() : null; if (!planned?.size) return;
    const times = new Map<string, Schedule>();
    for (const l of L) {
      const had = out[l.line], p = had && l.type === "task" && !l.done && planned.get(stepId(doc, l.key)); if (!p) continue;
      const name = isLater(p.line) ? Days.dayName(Days.day(p.line.dates!.when!), c.dates.T) : docName(p.plan); let at = "";
      if (p.i === 0) {
        let P = times.get(p.plan.id); if (!P) times.set(p.plan.id, (P = planSchedule(p.plan)));
        const t = P.at.get(p.line.line); if (t) at = ` ${timeParts(t).clock}`;
      }
      had.parts.unshift({ k: "goto", docId: p.plan.id, line: p.line.line, text: name.toLowerCase() + at, title: `On ${name}. Go to it` });
    }
  }
  // What the answer column says about a deadline, and the days on offer while you lay something out.
  function dateMarks(doc: Doc, L: PLine[], out: (Row | undefined)[]) {
    const E = c.dates; if (!doc.text.includes("!") && !E.plan) return;
    for (const l of L) {
      const x = l.dates?.by || E.plan ? E.at(doc.id, l.line) : null; if (!x || E.isDone(x)) continue;
      const had = out[l.line] ?? row([]), on = E.plan?.map.get(x.id);
      if (on != null) out[l.line] = { ...had, parts: [{ k: "laid", text: E.name(on) }, ...had.parts.filter((p) => !(p.k === "action" && p.cmd.do === "split" && !p.cmd.atEnd))] };
      else if (x.by != null && l.type !== "task" && !/\bnow\b/.test(had.cls)) {
        const v = E.verdict(x);
        out[l.line] = { ...had, parts: [{ k: "verdict", text: v.text, tone: v.tone, ...(v.lay && !E.plan ? { lay: { docId: doc.id, line: l.line } } : {}) }, ...had.parts] };
      }
    }
  }
  // A block running on one side of a link shows on the other too, with the same countdown and controls.
  function liveMarks(doc: Doc, L: PLine[], out: (Row | undefined)[]) {
    const r = c.run; if (!isActive(r) || r.won || r.docId === doc.id) return;
    const from = docById(r.docId); if (!from) return;
    let lines: PLine[] = [];
    if (r.kind === "plan" && doc.kind === "project") {
      const l = parse(from.text, "plan").find((x) => x.key === r.curKey), t = l && linkedStep(from, l.name);
      if (t && t.doc === doc) lines = L.filter((x) => x.type === "task" && x.key === t.line.key);
    } else if (r.kind === "project" && doc.kind === "plan" && !r.isBreak && r.taskKey) {
      lines = L.filter((x) => { if (x.type !== "task" || x.done) return false; const t = linkedStep(doc, x.name); return !!t && t.doc === from && t.line.key === r.taskKey; }).slice(0, 1);
    }
    const rest = segInfo()!.isBreak;
    for (const l of lines) {
      const had = out[l.line]?.parts.find((p) => p.k === "dots"), parts: RowPart[] = [];
      if (had && doc.kind === "project") { const dots = had.dots.slice(), k = dots.indexOf("off"); if (k >= 0) dots[k] = "cur"; parts.push({ ...had, dots }); }
      out[l.line] = row([...parts, controls(r), countdown(r, rest, "", `${docName(from)} · `)], "now mirror" + paused(r), rest ? "now b" : "now");
    }
  }
  function rows(doc: Doc): (Row | undefined)[] {
    const L = parseLines(doc.text, doc.kind);
    if (c.dates.plan || L.some((l) => l.dates || l.type === "q")) c.dates.index();
    const out = baseRows(doc, L);
    planMarks(doc, L, out); dateMarks(doc, L, out); liveMarks(doc, L, out);
    return out;
  }
  /** The line the timer is asking about, wherever it is: its page may not be open, or the line may be off screen. */
  function ask(): Ask | null {
    const a = activeAsk(); if (!a) return null;
    const p = askPill(a.doc, a.line as Task); if (p.k !== "ask") return null;
    return { docId: a.doc.id, line: a.line.line, key: a.key, title: a.line.title, label: p.label, question: p.title || "", actions: p.actions };
  }
  return { rows, ask, projHost };
}
