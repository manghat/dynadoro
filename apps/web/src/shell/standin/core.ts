// The real core for pages, and just enough of a timer to draw a run until the core's second half lands. Delete it then.
import { assemble, coreOf, type ActionPart, type AppState, type Command, type CommandResult, type Core, type CoreHost, type RunView } from "@dynadoro/core";
import { FIRST_PAGE } from "../first-page";

type LiveRun = NonNullable<ReturnType<typeof assemble>["run"]>;
const LAUNCH = "Competitive research #deep - 3\n  pricing pages, app store reviews\nOne page pitch - 2\nMVP scoping #essential - 4\n  Core flows - 2\n  Cut list - 1\nBuild - 5\nEmail Priya about the logo #work/clients - 15m\n\n? left\n";
const act = (cmd: Command, label: string, more: Partial<ActionPart> = {}): ActionPart => ({ k: "action", cmd, label, ...more });

export function createStandinCore(saved: AppState | null, host: CoreHost): Core {
  const c = assemble(saved, host), core = coreOf(c), now = () => host.now();
  if (!saved) { Object.assign(c.S.docs[0]!, FIRST_PAGE); c.S.docs[1]!.text = LAUNCH; }
  let armed = 0, ending = 0;
  const dur = (m: number) => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60); return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`; };
  const blank = (docId: string, kind: "plan" | "project"): LiveRun => ({ docId, kind, phase: "running", segStart: now(), pausedAt: null, extra: 0, startedAt: now(), items: [], index: 0, curKey: null, log: [] });
  const hold = (r: LiveRun) => Object.assign(r, { phase: "paused", segStart: now(), pausedAt: now(), extra: 0, held: { at: now(), away: false } });

  function begin(docId: string, key?: string, line?: number | null): CommandResult {
    const d = c.docById(docId)!, was = c.run;
    if (was && was.docId === docId && was.phase === "paused" && !key) return timer({ do: "toggle" });
    const plan = d.kind === "plan", all = plan ? c.planSnapshot(d, d.zoom).map((x) => ({ ...x, segs: undefined })) : [];
    const at = key ? all.findIndex((x) => x.key === key) : line != null ? all.findIndex((x) => x.line >= line) : 0;
    const items = all.slice(Math.max(0, at)), step = plan ? items[0] : key ? c.projectTasks(d).find((x) => x.key === key) : c.nextTask(d, null, d.zoom);
    if (!step) return { ok: false, note: "Add a step with a number to start" };
    if (c.busyRun() && now() - armed > 3000) { armed = now(); return { ok: false, confirm: true, note: `The timer is running. Start ${step.title} instead?` }; }
    c.run = plan ? { ...blank(docId, "plan"), scope: d.zoom, items, curKey: step.key, from: at > 0 ? { key: step.key, skip: all.slice(0, at).map((x) => x.key) } : null }
      : { ...blank(docId, "project"), scope: d.zoom, taskKey: step.key, lastKey: step.key, title: step.title, note: step.note };
    const f = c.S.settings.focusStart; if (f !== "last") c.S.settings.focusMode = f === "on";
    c.cue(step.isBreak ? "break" : "focus", true); return { ok: true };
  }
  function finish(done: boolean, by: boolean) {
    const r = c.run!, d = c.docById(r.docId)!, spent = Math.min(c.elapsedMs(), c.segTotal()) / 60000;
    if (r.kind === "plan") {
      const it = r.items[r.index]!; r.log = [...(r.log ?? []), { key: it.key, mins: spent, planned: it.mins }];
      if (done) { check(d.id, c.runTaskLine(r, d)); host.celebrate?.({ kind: "step", docId: d.id, key: it.key, title: it.title, nth: ++c.S.wins.n }); }
      const next = done ? r.items.splice(r.index, 1) && r.items[r.index] : r.items[++r.index];
      if (!next) return end(r, "plan", d.id, d.name);
      Object.assign(r, { curKey: next.key, segStart: now(), pausedAt: null, extra: 0, phase: "running", held: null });
      if (!next.isBreak) hold(r);
      return c.cue(next.isBreak ? "break" : "held", by);
    }
    if (!r.isBreak) {
      if (done) { check(d.id, c.runTaskLine(r, d)); host.celebrate?.({ kind: "step", docId: d.id, key: r.taskKey ?? undefined, title: r.title, nth: ++c.S.wins.n }); }
      else if (r.taskKey) d.progress[r.taskKey] = (d.progress[r.taskKey] ?? 0) + 1;
      if (!c.nextTask(d, r.lastKey, r.scope)) return end(r, "project", d.id, d.name);
      Object.assign(r, { isBreak: true, taskKey: null, segStart: now(), pausedAt: null, extra: 0, phase: "running", held: null }); return c.cue("break", by);
    }
    Object.assign(r, { phase: "ready", isBreak: false, pending: false, pausedAt: null }); c.cue("held", by);
  }
  const check = (docId: string, line: number) => { const d = c.docById(docId)!, m = line >= 0 && c.toggleChecks(d.text, d.kind, [line]); if (m) c.onDocText(d, m.text); };
  const end = (r: LiveRun, kind: "plan" | "project", docId: string, title: string) => { Object.assign(r, { phase: "done", finishedAt: now(), pausedAt: null }); host.celebrate?.({ kind, docId, title }); c.cue("done", false); };

  function timer(cmd: Command): CommandResult {
    const r = c.run, live = c.isActive(r);
    switch (cmd.do) {
      case "start": return begin(cmd.docId, undefined, cmd.line);
      case "startStep": return begin(cmd.docId, cmd.key);
      case "restartPlan": c.run = null; return begin(cmd.docId);
      case "resetPlan": { const d = c.docById(cmd.docId)!; d.progress = {}; if (r?.docId === d.id) c.run = null; return { ok: true }; }
      case "focusMode": c.S.settings.focusMode = cmd.on ?? !c.S.settings.focusMode; return { ok: true };
      case "end": if (live && !r.held && now() - ending > 3000) { ending = now(); return { ok: false, confirm: true, note: "Press again to end the timer" }; } c.run = null; return { ok: true };
      case "toggle": {
        if (!r || !live) return { ok: false };
        if (r.phase === "running") { r.phase = "paused"; r.pausedAt = now(); return { ok: true }; }
        r.segStart += now() - (r.pausedAt ?? now()); r.pausedAt = null; r.phase = "running"; if (r.held) { r.held = null; c.cue("focus", true); }
        return { ok: true };
      }
      case "add5": if (!r || !live) return { ok: false }; r.extra += 300000; return { ok: true };
      case "restartBlock": if (!r || !live) return { ok: false }; Object.assign(r, { segStart: now(), extra: 0, pausedAt: r.pausedAt && now() }); return { ok: true };
      case "skip": case "skipBreak": if (!r || !live) return { ok: false }; finish(false, true); return { ok: true };
      case "done": if (!r || !live || r.isBreak) return { ok: false }; finish(true, true); return { ok: true };
      default: return { ok: false };
    }
  }
  const TIMER = new Set<Command["do"]>(["start", "startStep", "restartPlan", "resetPlan", "focusMode", "end", "toggle", "add5", "restartBlock", "skip", "skipBreak", "done"]);

  function run(): RunView | null {
    const r = c.run, d = r && c.docById(r.docId); if (!r || !d) return null;
    const i = c.segInfo()!, left = c.remainingMs(), held = !!r.held, plan = r.kind === "plan", next = plan ? r.items[r.index + 1] : c.nextTask(d, r.lastKey, r.scope);
    const base = { docId: d.id, docName: c.docName(d), phase: r.phase, held, paused: r.phase === "paused" && !held, isBreak: i.isBreak, won: false, lastMinute: c.lastMinute(), title: i.title, path: i.path, note: i.note, line: c.runTaskLine(r, d), frac: c.fracDone(), remainingMs: left, secondary: [] as ActionPart[], next: next ? `Next ${next.title} · ${dur(next.mins ?? c.S.settings.pomo)}` : "Last block. Finish strong." };
    if (r.phase === "done") {
      const log = r.log ?? [], mins = log.reduce((a, x) => a + x.mins, 0);
      return { ...base, eyebrow: "", title: "That’s the plan. All done", line: -1, until: "", primary: act({ do: "restartPlan", docId: d.id }, "Run it again"), secondary: [act({ do: "end" }, "Clear")], summary: `${log.length} block${log.length === 1 ? "" : "s"} and ${dur(mins)}, ${c.fmtTime(r.startedAt)} to ${c.fmtTime(r.finishedAt ?? now())}.` };
    }
    if (r.phase === "ready") return { ...base, eyebrow: "Break’s over", title: next?.title ?? d.name, line: next?.line ?? -1, until: "Ready when you are", primary: next ? act({ do: "startStep", docId: d.id, key: next.key }, "Start", { icon: "play", primary: true }) : null, secondary: [act({ do: "end" }, "End")] };
    return { ...base, eyebrow: base.lastMinute ? "1 min left · wrapping up?" : i.isBreak ? "Break" : plan ? `Focus · ${r.index + 1} of ${r.items.length}` : "Focus", until: held ? "ready when you are" : `until ${c.fmtTime(now() + left)}`, primary: held ? act({ do: "toggle" }, "Start", { icon: "play", primary: true }) : act({ do: "toggle" }, base.paused ? "Resume" : "Pause", { icon: base.paused ? "play" : "pause", primary: true }),
      secondary: [act({ do: "add5" }, "+5"), act({ do: "end" }, "End"), act({ do: "done" }, "Done", { icon: "check" }), act({ do: "skip" }, "Finish", { icon: "skip" })] };
  }
  return Object.assign(Object.create(core) as Core, {
    dispatch: (cmd: Command) => (TIMER.has(cmd.do) ? c.together(() => { const r = timer(cmd); if (r.ok) c.commit(); return r; }) : core.dispatch(cmd)),
    tick: () => c.together(() => { core.tick(); if (c.run?.phase === "running" && c.remainingMs() <= 0) { finish(false, false); c.commit("tick"); } }),
    run,
  });
}
