// The one door in: every button, key and gesture is a Command.
import type { AppState, Command, CommandResult, Doc } from "./types";
import type { Base } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { makeMap } from "./map";
import { itemOf, subEnd, type Outline } from "./outline";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import type { Side } from "./side";
import type { Target, Timer } from "./timer";
import type { makeView } from "./view";
import { blankDoc } from "./state";
import { plainText } from "./text";

const NO: CommandResult = { ok: false };

export function makeCommands(c: Base & Parse & Rollup & Outline & Clock & Plan & Links & Pages & Timer & Side & ReturnType<typeof makeMap> & ReturnType<typeof makeView>) {
  const { parseLines, docById, toggleChecks, moveBlock, dropBlock, onDocText, view, unhide } = c;
  let gone: { doc: Doc; at: number; run: AppRun; current: string; lists: AppState["settings"]["planFor"] } | null = null;
  type AppRun = Base["run"];

  const done = (more?: Partial<CommandResult>): CommandResult => { c.commit(); return { ok: true, ...more }; };
  const pairsOf = (order: number[]) => order.map((o, n): [number, number] => [o, n]);
  const unfold = (d: Doc, key?: string | null) => { if (key && d.folded) delete d.folded[key]; };

  // A step that's bigger than about 4 pomodoros gets a "split" that opens a line under it.
  // A parent's "spare" opens one at the end of its branch instead (atEnd), indented like its children.
  function splitTask(d: Doc, line: number, atEnd?: boolean): CommandResult {
    const raws = d.text.split("\n"), L = parseLines(d.text, d.kind), l = L[line]; if (!l) return NO;
    let at = subEnd(L, line) + 1, ind = l.ind + 2;
    if (atEnd && l.end > line) { at = l.end + 1; const kid = L.slice(line + 1, l.end + 1).find((x) => x.ind >= 0 && x.type !== "sub"); if (kid) ind = kid.ind; }
    raws.splice(at, 0, " ".repeat(ind));
    unfold(d, l.key); onDocText(d, raws.join("\n"));
    return done({ docId: d.id, line: at });
  }
  function drop(d: Doc, lines: number[], at: number, depth: number): CommandResult {
    // The line shown above the gap, and no shallower than the branch you're zoomed into.
    const L = parseLines(d.text, d.kind), v = view(d), lifted = (i: number) => lines.some((f) => L[f] && i >= f && i <= L[f].end);
    let above: number | undefined;
    for (let i = Math.min(at, L.length) - 1; i >= v.from; i--) if (!v.hidden[i] && !lifted(i) && L[i]!.type !== "blank") { above = i; break; }
    if (above == null && v.root != null) above = v.root;
    const m = dropBlock(d.text, d.kind, lines, at, depth, { ...(above != null ? { above } : {}), min: v.root != null ? L[v.root]!.depth + 1 : 0 }); if (!m) return NO;
    onDocText(d, m.text, pairsOf(m.order)); unfold(d, m.parent);
    return done({ docId: d.id, line: m.at });
  }
  function remove(id: string): CommandResult {
    const S = c.S, at = S.docs.findIndex((d) => d.id === id); if (at < 0) return NO;
    const mine = S.run?.docId === id;
    gone = { doc: S.docs[at]!, at, run: mine ? c.run : null, current: S.current, lists: c.planLists() };
    if (mine) S.run = null;
    c.unlist(new Set([id])); S.docs.splice(at, 1);
    if (!S.docs.length) S.docs.push(blankDoc(c, "plan", "Today", ""));
    S.current = (S.docs[Math.min(at, S.docs.length - 1)] || S.docs[0]!).id;
    return done({ docId: S.current, note: `Deleted ${c.docName(gone.doc)}` });
  }
  function undelete(): CommandResult {
    if (!gone || docById(gone.doc.id)) return NO;
    const { doc, at, run, current, lists } = gone; gone = null;
    c.S.docs.splice(at, 0, doc); c.S.current = current;
    if (run && !c.S.run) c.run = run;
    if (doc.kind === "plan") c.relist(doc, lists);
    return done({ docId: doc.id });
  }

  // ─── The timer ───
  // Cutting a running block short asks first: the same command again within a few seconds goes through.
  let asked = { what: "", at: 0 };
  function sure(cmd: Command, note: string): CommandResult | null {
    const what = JSON.stringify(cmd);
    if (asked.what === what && c.now() - asked.at < 3000) { asked = { what: "", at: 0 }; return null; }
    asked = { what, at: c.now() }; return { ok: false, confirm: true, note };
  }
  const did = (ok: boolean): CommandResult => {
    const r = c.run; if (!ok) return NO;
    const line = r ? c.runTaskLine(r, docById(r.docId)) : -1;
    return { ok, ...(r ? { docId: r.docId } : {}), ...(line >= 0 ? { line } : {}) };
  };
  // ⌘↵ and a line's play button. On the run's own line it carries on with it; on another step it switches; with no
  // line (or nothing open below it) the page starts from the top.
  function start(cmd: Command & { do: "start" }, d: Doc): CommandResult {
    const r = c.run, here = !!r && r.docId === d.id, t: Target | null = cmd.line == null ? null : c.startTarget(d, cmd.line);
    if (here && (c.isActive(r) || r.phase === "ready") && (!t || c.targetIsRun(d, r, t))) {
      if (r.phase === "ready") return did(c.readyPrimary());
      if (r.won) return did(c.wonPrimary());
      return did(r.phase === "paused" ? c.cmd("toggle") : true);
    }
    if (c.busyRun() && (t || !here)) {
      const no = sure(cmd, t ? `A block is running. Press again to start ${plainText(t.title)} instead` : `A block is running on ${c.docName(docById(r!.docId)!)}. Press again to start this page instead`);
      if (no) return no;
    }
    if (d.kind === "plan") return did(!t ? c.restartPlan(d.id, d.zoom) : t.group ? c.restartPlan(d.id, t.group.key) : c.restartPlan(d.id, d.zoom, t.index));
    if (t) return did(c.startPomodoro(d.id, t.step!.key, t.within));
    const n = c.nextTask(d, here ? r.lastKey : null, d.zoom); return did(!!n && c.startPomodoro(d.id, n.key));
  }
  function startStep(cmd: Command & { do: "startStep" }, d: Doc): CommandResult {
    const r = c.run;
    if (r && r.docId === d.id && r.kind === "project" && !r.isBreak && c.isActive(r) && r.taskKey === cmd.key) return did(true);
    // Between pomodoros, the step it offers carries on inside the branch the run started in.
    if (r && r.docId === d.id && r.phase === "ready" && !r.pending && c.nextTask(d, r.lastKey, r.scope)?.key === cmd.key) return did(c.readyAction("go", cmd.key));
    if (!c.projectTasks(d).some((x) => x.key === cmd.key)) return NO;
    return (c.busyRun() && sure(cmd, "Switch?")) || did(c.startPomodoro(d.id, cmd.key));
  }
  function restartPlan(cmd: Command & { do: "restartPlan" }, d: Doc): CommandResult {
    const r = c.run, mine = r && r.docId === d.id && r.kind === "plan" ? r : null;
    if (mine?.phase === "done") return did(c.restartPlan(d.id, mine.scope));
    return (c.busyRun() && sure(cmd, mine ? "Press again to restart" : "Replace the running timer?")) || did(d.kind === "plan" && c.restartPlan(d.id, d.zoom));
  }
  // Clears a project's logged pomodoros, or a plan's finished run.
  function resetPlan(cmd: Command & { do: "resetPlan" }, d: Doc): CommandResult {
    const over = c.run?.docId === d.id && c.run.phase === "done";
    if (d.kind === "plan" ? !over : !Object.values(d.progress).some(Boolean)) return NO;
    const no = d.kind === "project" ? sure(cmd, "Press again to reset") : null; if (no) return no;
    if (d.kind === "plan") c.run = null; else d.progress = {};
    return done();
  }
  function end(cmd: Command): CommandResult {
    if (!c.run) return NO;
    if (!c.isActive(c.run)) return did(c.readyAction("clear"));
    return sure(cmd, "Press again to end the timer") || did(c.cmd("stop"));
  }
  function focusMode(on = !c.S.settings.focusMode): CommandResult {
    c.S.settings.focusMode = on;
    return done({ note: on ? (c.isActive(c.run) ? "Focus mode · only the running step" : "Focus mode is on for the next block") : "Focus mode off" });
  }

  function dispatch(cmd: Command): CommandResult {
    const S = c.S, d = "docId" in cmd ? docById(cmd.docId) : undefined;
    if ("docId" in cmd && !d) return NO;
    switch (cmd.do) {
      case "start": return start(cmd, d!);
      case "startStep": return startStep(cmd, d!);
      case "toggle": return did(c.cmd("toggle"));
      case "skip": return did(c.cmd("skip"));
      case "restartBlock": return did(c.cmd("restart"));
      case "add5": return did(c.cmd("add5"));
      case "end": return end(cmd);
      case "done": return did(c.doneRun());
      case "restartPlan": return restartPlan(cmd, d!);
      case "resetPlan": return resetPlan(cmd, d!);
      case "break": return did(S.run?.phase === "ready" ? !!S.run.pending && c.readyAction("break") : c.breakNow());
      case "skipBreak": return did(S.run?.phase === "ready" && !!S.run.pending && c.readyAction("skipbreak"));
      case "wonNext": return did(c.wonPrimary());
      case "wonBreak": return did(c.breakNow());
      case "breather": return did(c.takeBreather());
      case "answer": return did(c.answerLine(cmd.docId, cmd.key, cmd.with));
      case "focusMode": return focusMode(cmd.on);
      case "text": if (d!.text === cmd.text) return { ok: true }; onDocText(d!, cmd.text); return done();
      case "logPomodoro": { const n = d!.progress[cmd.key] || 0; d!.progress[cmd.key] = cmd.index < n ? cmd.index : cmd.index + 1; return done(); }
      case "planOneMore": return c.bumpEstimate(cmd.docId, cmd.key) ? done() : NO;
      case "check": {
        // Checking off a line that's asking "done?" is the answer to it.
        const L = parseLines(d!.text, d!.kind), one = cmd.lines.length === 1 ? L[itemOf(L, cmd.lines[0]!)] : undefined;
        if (one && c.isDue(d!, one)) return did(c.answerLine(d!.id, one.key, "done"));
        const m = toggleChecks(d!.text, d!.kind, cmd.lines); if (!m) return NO; onDocText(d!, m.text); return done();
      }
      case "split": return splitTask(d!, cmd.line, cmd.atEnd);
      case "move": {
        const v = view(d!), m = moveBlock(d!.text, d!.kind, cmd.line, cmd.dir, v.from, v.to); if (!m) return NO;
        onDocText(d!, m.text, pairsOf(m.order)); unfold(d!, m.unfold);
        return done({ docId: d!.id, line: m.at });
      }
      case "drop": return drop(d!, cmd.lines, cmd.at, cmd.depth);
      case "planFor": { const r = c.planFor(cmd.docId, cmd.line, cmd.list); if (r.ok) c.commit(); return r; }
      case "fold": { const on = cmd.on ?? !d!.folded[cmd.key]; if (on) d!.folded[cmd.key] = true; else delete d!.folded[cmd.key]; return done(); }
      case "zoom": {
        const key = cmd.key || null; if (key && !parseLines(d!.text, d!.kind).some((l) => l.type !== "blank" && l.key === key)) return NO;
        d!.zoom = key; unfold(d!, key); return done();
      }
      case "reveal": return unhide(d!, cmd.line) ? done({ docId: d!.id, line: cmd.line }) : NO;
      case "hideDone": {
        const on = cmd.on ?? !S.settings.hideDone; if (on === !!S.settings.hideDone) return { ok: true };
        S.settings.hideDone = on; c.forgetDone(); return done({ note: on ? "Done lines hidden" : "Showing done lines" });
      }
      case "select": S.current = cmd.docId; return done({ docId: cmd.docId });
      case "newDoc": { const n = blankDoc(c, cmd.kind, cmd.name, cmd.text); n.dir = cmd.make ? c.makeDirs(cmd.make) : (cmd.dir && c.folderAt(cmd.dir)) || ""; c.revealDir(n.dir); S.docs.push(n); S.current = n.id; return done({ docId: n.id }); }
      case "rename": d!.name = cmd.name; return done();
      case "delete": return remove(cmd.docId);
      case "undelete": return undelete();
      case "newFolder": { const folder = c.addFolder(cmd.name ?? "New folder", (cmd.dir && c.folderAt(cmd.dir)) || ""); c.revealDir(folder.slice(0, Math.max(0, folder.lastIndexOf("/")))); return done({ folder }); }
      case "place": { const r = c.place(cmd.rows, cmd.dir, cmd.after); return r ? done({ rows: r.ids, note: r.note }) : NO; }
      case "renameFolder": { const folder = c.renameFolder(cmd.path, cmd.name); return folder ? done({ folder }) : NO; }
      case "removeRows": { const note = c.removeItems(cmd.rows, cmd.next); return note ? done({ note, docId: S.current }) : NO; }
      case "sideUndo": { const r = c.sideUndo(); return typeof r === "string" ? { ok: false, note: r } : r ? done({ docId: S.current }) : NO; }
      case "planNext": { const r = c.planNext(cmd.docs, cmd.list); if (r.ok) c.commit(); return r; }
      case "planStep": { const r = c.planStep(cmd.docId, cmd.line, cmd.list); if (r.ok) c.commit(); return r; }
      case "pins": c.setPins(cmd.docs); return done();
      case "listPlan": return c.listPlan(cmd.docId, cmd.at, cmd.kept) ? done({ docId: cmd.docId }) : NO;
      case "keepPlan": return c.keepPlan(cmd.docId, cmd.on) ? done({ docId: cmd.docId }) : NO;
      case "aside": c.setAside(cmd.path, cmd.on); return done();
      case "shut": c.setShut(cmd.paths, cmd.on); return done();
      case "set": Object.assign(S.settings, cmd.settings); return done();
      case "pages": cmd.edits.forEach((e) => { const p = docById(e.docId); if (!p) return; if (e.meta) { p.meta = e.meta; p.updated = c.now(); } if (e.text !== p.text) onDocText(p, e.text); }); return done();
      case "comeRound": cmd.pages.forEach((e) => { const p = docById(e.docId); if (!p) return; e.keys.forEach((k) => { delete p.progress[k]; }); onDocText(p, e.text); }); return cmd.pages.length ? done() : NO;
      default: return NO;
    }
  }
  return { dispatch };
}
