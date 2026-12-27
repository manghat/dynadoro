// The one door in: every button, key and gesture is a Command.
import type { Command, CommandResult, Doc } from "./types";
import type { Base } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { Outline } from "./outline";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Rollup } from "./rollup";
import type { makeView } from "./view";
import { blankDoc } from "./state";

const NO: CommandResult = { ok: false };

export function makeCommands(c: Base & Parse & Rollup & Outline & Clock & Links & Pages & ReturnType<typeof makeView>) {
  const { parseLines, docById, toggleChecks, moveBlock, dropBlock, onDocText, view, unhide } = c;
  let gone: { doc: Doc; at: number; run: AppRun; current: string } | null = null;
  type AppRun = Base["run"];

  const done = (more?: Partial<CommandResult>): CommandResult => { c.commit(); return { ok: true, ...more }; };
  const pairsOf = (order: number[]) => order.map((o, n): [number, number] => [o, n]);
  const unfold = (d: Doc, key?: string | null) => { if (key && d.folded) delete d.folded[key]; };

  // A step that's bigger than about 4 pomodoros gets a "split" that opens a line under it.
  // A parent's "spare" opens one at the end of its branch instead (atEnd), indented like its children.
  function splitTask(d: Doc, line: number, atEnd?: boolean): CommandResult {
    const raws = d.text.split("\n"), L = parseLines(d.text, d.kind), l = L[line]; if (!l) return NO;
    let at = line + 1, ind = l.ind + 2;
    if (atEnd && l.end > line) { at = l.end + 1; const kid = L.slice(line + 1, l.end + 1).find((x) => x.ind >= 0); if (kid) ind = kid.ind; }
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
    gone = { doc: S.docs[at]!, at, run: mine ? c.run : null, current: S.current };
    if (mine) S.run = null;
    S.docs.splice(at, 1);
    if (!S.docs.length) S.docs.push(blankDoc(c, "plan", "Today", ""));
    S.current = (S.docs[Math.min(at, S.docs.length - 1)] || S.docs[0]!).id;
    return done({ docId: S.current, note: `Deleted ${c.docName(gone.doc)}` });
  }
  function undelete(): CommandResult {
    if (!gone || docById(gone.doc.id)) return NO;
    const { doc, at, run, current } = gone; gone = null;
    c.S.docs.splice(at, 0, doc); c.S.current = current;
    if (run && !c.S.run) c.run = run;
    return done({ docId: doc.id });
  }

  function dispatch(cmd: Command): CommandResult {
    const S = c.S, d = "docId" in cmd ? docById(cmd.docId) : undefined;
    if ("docId" in cmd && !d) return NO;
    switch (cmd.do) {
      case "text": if (d!.text === cmd.text) return { ok: true }; onDocText(d!, cmd.text); return done();
      case "logPomodoro": { const n = d!.progress[cmd.key] || 0; d!.progress[cmd.key] = cmd.index < n ? cmd.index : cmd.index + 1; return done(); }
      case "planOneMore": return c.bumpEstimate(cmd.docId, cmd.key) ? done() : NO;
      case "check": { const m = toggleChecks(d!.text, d!.kind, cmd.lines); if (!m) return NO; onDocText(d!, m.text); return done(); }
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
      case "newDoc": { const n = blankDoc(c, cmd.kind, cmd.name, cmd.text); S.docs.push(n); S.current = n.id; return done({ docId: n.id }); }
      case "rename": d!.name = cmd.name; return done();
      case "delete": return remove(cmd.docId);
      case "undelete": return undelete();
      case "set": Object.assign(S.settings, cmd.settings); return done();
      default: return NO;
    }
  }
  return { dispatch };
}
