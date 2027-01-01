// The keys, as in docs/OUTLINE.md "Interactions". Each works on the page's text; moves, checks and folds go through the
// core, which carries logged pomodoros and a running timer along with the line.
import { deleteLineBoundaryBackward, isolateHistory, redo, undo } from "@codemirror/commands";
import { EditorSelection, Transaction, type ChangeSpec, type EditorState } from "@codemirror/state";
import { EditorView, type KeyBinding } from "@codemirror/view";
import { SUB_RE, itemOf, onSize, subEnd, type Kind, type Line } from "@dynadoro/core";
import { deleteChar } from "./basekeys";
import type { LineDone, LineOp } from "../shell/ports";
import type { Controller } from "./controller";
import { dateAhead, dateLines, joinDates } from "./dates";
import { hiddenAt, hiddenField, neighbour, shownSpan, structural, subMark, textEnd, textStart } from "./hidden";
import { BOX_RE, CHECK_RE, columns, dedent, defaultUnit, leadOf, stepNumber } from "./text";

export type EditorCommand = "indent" | "outdent" | "up" | "down" | "check" | "more" | "less" | "dash" | "question" | "tag" | "date" | "zoomIn" | "zoomOut" | "fold" | "subline"
  | "bold" | "italic" | "code" | "link" | "undo" | "redo";

const own = (user: string) => [Transaction.userEvent.of(user), isolateHistory.of("full" as const)];
const edit = (v: EditorView, changes: ChangeSpec, caret: number, user = "input") => v.dispatch({ changes, selection: { anchor: caret }, scrollIntoView: true, annotations: own(user) });
/** Page lines the selection covers, skipping hidden ones. A selection ending at a line's start doesn't take that line. */
export function selectedLines(state: EditorState): number[] {
  const s = state.selection.main, h = state.field(hiddenField), a = state.doc.lineAt(s.from), out: number[] = [];
  let b = state.doc.lineAt(s.to); if (!s.empty && b.from > a.from && s.to <= textStart(state, b)) b = state.doc.line(b.number - 1);
  for (let n = a.number; n <= b.number; n++) if (!hiddenAt(h, state.doc.line(n).from)) out.push(n - 1);
  return out;
}

export function indent(c: Controller, dir: 1 | -1, dropDash = false): boolean {
  const { view } = c, { state } = view, { lines: L, doc } = c.page(state), pad = state.field(hiddenField).pad, seen = new Set<number>(), tops: number[] = [], changes: { from: number; to?: number; insert?: string }[] = [];
  for (const n of selectedLines(state)) {
    const f = itemOf(L, n), l = L[f]; if (!l || l.type === "blank" || f === c.root || seen.has(f)) continue;
    const by = dir > 0 ? 2 : Math.min(2, l.ind - pad); if (by <= 0) continue;
    tops.push(f);
    for (let j = f; j <= l.end; j++) {
      if (seen.has(j)) continue; seen.add(j);
      const x = state.doc.line(j + 1); if (!x.text.trim()) continue;
      if (dir > 0) changes.push({ from: x.from, insert: "  " }); else changes.push({ from: x.from, to: x.from + x.length - dedent(x.text, by).length });
    }
  }
  if (dropDash) { const x = state.doc.lineAt(state.selection.main.head), e = textEnd(state, x), m = /\s*[-–—:]\s*$/.exec(x.text.slice(0, e - x.from)); if (m) changes.push({ from: x.from + m.index, to: e }); }
  if (!changes.length) return true;
  const set = state.changes(changes); view.dispatch({ changes: set, selection: state.selection.map(set, 1), annotations: [structural.of(true), ...own("input.indent")], scrollIntoView: true });
  // Indenting under a folded line opens it, so the line doesn't vanish.
  if (dir > 0) for (const f of tops) { const now = c.core.lines(c.doc), p = now[f]?.parent ?? -1; if (p >= 0 && doc.folded[now[p].key]) c.run({ do: "fold", docId: doc.id, key: now[p].key, on: false }); }
  return true;
}
const looksDone = (c: Controller, line: number) => { const l = c.page(c.view.state).lines[line]; return !!l && (l.type === "task" || l.type === "group" || l.type === "q" || l.type === "comment" || l.type === "code"); };
function tab(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head), e = textEnd(state, l), words = l.text.slice(0, e - l.from), end = s.empty && !state.sliceDoc(s.head, e).trim();
  if (subMark(state, l)) return indent(c, 1);
  if (s.empty && !l.text.trim()) { edit(c.view, { from: s.head, insert: "  " }, s.head + 2); return true; }
  if (end && /\S\s+[-–—:]\s*$/.test(words) && !looksDone(c, l.number - 1)) return indent(c, 1, true);
  if (end && !/[-–—:]\s*$/.test(words) && !looksDone(c, l.number - 1)) return dash(c);
  return indent(c, 1);
}
/** " - ", ready for a number: the quickest way to give a line a length. */
function dash(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, before = state.sliceDoc(Math.max(0, s.from - 1), s.from), l = state.doc.lineAt(s.from), add = s.from <= textStart(state, l) ? "- " : before === " " ? "- " : " - ";
  edit(c.view, { from: s.from, to: s.to, insert: add }, s.from + add.length); return true;
}
/** Markdown lists carry on: the next line's own `- `, `- [ ] ` or `2. `. */
function listMark(body: string): string {
  const box = BOX_RE.exec(body), li = /^([-*+•])\s+\S/.exec(body.replace(CHECK_RE, "")), num = /^(\d+)([.)])\s+\S/.exec(body);
  return box ? body.slice(0, box[0].indexOf("[")) + "[ ] " : li ? li[1] + " " : num ? `${+num[1] + 1}${num[2]} ` : "";
}
/** On a parent whose lines show, the new line is its first child. `e`: the last line that's the parent itself. */
function childLead(state: EditorState, pl: Line, e: { from: number; to: number; number: number }, lead: string): string {
  const n = neighbour(state, e.from, 1), below = e.number < state.doc.lines && hiddenAt(state.field(hiddenField), e.to + 1);
  return n && !below && n.number - 1 <= pl.end ? leadOf(n.text) : below ? lead + "  " : lead;
}
function enter(c: Controller): boolean {
  const { view } = c, { state } = view, at = state.selection.main, l = state.doc.lineAt(at.from), lead = leadOf(l.text), body = l.text.slice(lead.length), t = l.from + lead.length, h = state.field(hiddenField);
  // Where the words end, it's the end of the line: the line keeps its dates.
  const s = at.empty && at.head < l.to && at.head === textEnd(state, l) ? EditorSelection.cursor(l.to) : at;
  if (subMark(state, l) && s.to <= l.to) return enterSub(c);
  // On an empty indented line it steps out a level.
  if (s.empty && !body && columns(lead) > h.pad) { const to = " ".repeat(Math.max(h.pad, columns(lead) - 2)); edit(view, { from: l.from, to: l.to, insert: to }, l.from + to.length); return true; }
  // Before the text: a line opens above, and the caret stays on the text.
  if (s.empty && s.from <= t && body) { edit(view, { from: l.from, insert: lead + "\n" }, l.from + lead.length * 2 + 1); return true; }
  const { lines: L, doc } = c.page(state), pl: Line | undefined = L[l.number - 1], code = pl?.type === "code";
  let next = lead;
  // At the end of an item, what comes next goes after its sublines.
  const atEnd = s.empty && !state.sliceDoc(s.from, l.to).trim(), e = atEnd ? state.doc.line(subEnd(L, l.number - 1) + 1) : l;
  if (atEnd && pl?.kids && !doc.folded[pl.key]) next = childLead(state, pl, e, lead);
  if (!code && s.empty && s.from === l.to && /^(?:[-*+•]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)$/.test(body)) { edit(view, { from: t, to: l.to }, t); return true; }
  const fence = !code && s.empty && s.from === l.to && /^(`{3,}|~{3,})[^`]*$/.exec(body);
  if (fence) { edit(view, { from: s.from, insert: `\n${lead}\n${lead}${fence[1]}` }, s.from + 1 + lead.length); return true; }
  if (!code && next === lead) {
    next += listMark(body);
  }
  if (e !== l) { view.dispatch({ changes: { from: e.to, insert: "\n" + next }, selection: { anchor: e.to + 1 + next.length }, scrollIntoView: true, annotations: own("input") }); return true; }
  // A split before a space starts the new line on the word. With only spaces left, there's nothing to split.
  const last = state.doc.lineAt(s.to), bare = s.empty && !state.sliceDoc(s.to, last.to).trim(), from = bare ? last.to : s.from; let to = bare ? last.to : s.to; while (to < last.to && /[ \t]/.test(state.sliceDoc(to, to + 1))) to++;
  view.dispatch({ changes: { from, to, insert: "\n" + next }, selection: { anchor: from + 1 + next.length }, scrollIntoView: true, annotations: own("input") });
  return true;
}

// ─── Sublines (docs/PRODUCT.md "Sublines") ───
// `//> text` under its item. The mark is never drawn. These keys work on the whole page (`structural`), not only on what
// shows: what's folded under an item stays after its sublines.
const place = (c: Controller, changes: ChangeSpec, caret: number, user = "input") => { c.view.dispatch({ changes, selection: { anchor: caret }, scrollIntoView: true, annotations: [structural.of(true), ...own(user)] }); return true; };
const caretTo = (c: Controller, at: number) => { c.view.dispatch({ selection: { anchor: at }, scrollIntoView: true, userEvent: "select" }); return true; };
/** To the end of an item's sublines, with a first one if it has none. */
export function openSub(c: Controller, item: number): boolean {
  const { view } = c, { lines: L } = c.page(view.state), e = subEnd(L, item), l = view.state.doc.line(e + 1), add = "\n" + " ".repeat(L[item].ind + 2) + "//> ";
  if (e > item) caretTo(c, l.to); else place(c, { from: l.to, insert: add }, l.to + add.length);
  view.focus(); return true;
}
/** ⇧↵: from an item to its subline, and back to the end of the item. On a blank line or in code it's Enter. */
function subKey(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, n = state.doc.lineAt(s.from).number, { lines: L } = c.page(state), l = L[n - 1];
  if (!l || state.doc.lineAt(s.to).number !== n || l.type === "blank" || l.type === "code") return enter(c);
  if (l.type !== "sub") return openSub(c, n - 1);
  const item = itemOf(L, n - 1); if (item === c.root) { c.props.onUp?.(); return true; }
  return caretTo(c, state.doc.line(item + 1).to);
}
/** Enter in a subline goes on in it; on an empty last one it's done with, and the next line of the page opens. */
function enterSub(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.from), { lines: L, doc } = c.page(state), n = l.number - 1, item = itemOf(L, n);
  if (l.to > textStart(state, l) || subEnd(L, item) !== n) return putInSub(c, ["", ""], true);
  const P = L[item], it = state.doc.line(item + 1), lead = item === c.root ? " ".repeat(state.field(hiddenField).pad) : leadOf(it.text), h = state.field(hiddenField);
  let next = lead;
  if (item !== c.root) { if (P.kids && !doc.folded[P.key]) next = childLead(state, P, l, lead); if (next === lead) next += listMark(it.text.slice(lead.length)); }
  // The empty subline becomes the new line, unless what's hidden under the item comes in between.
  const below = l.to < state.doc.length ? hiddenAt(h, l.to + 1) : undefined, last = below ? Math.min(state.doc.lineAt(below.to).number - 1, c.root != null ? L[c.root].end : L.length - 1) : n;
  if (last <= n) return place(c, { from: l.from, to: l.to, insert: next }, l.from + next.length);
  const at = state.doc.line(last + 1).to; return place(c, [{ from: l.from - 1, to: l.to }, { from: at, insert: "\n" + next }], at - (l.to - l.from) + next.length);
}
/** Text into the subline the selection is in, one more subline per piece. */
function putInSub(c: Controller, pieces: string[], trim = false, user = "input"): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.from), text = pieces.join(`\n${leadOf(l.text)}//> `), from = Math.max(s.from, textStart(state, l));
  let to = Math.max(from, s.to); if (trim) while (to < l.to && /[ \t]/.test(state.sliceDoc(to, to + 1))) to++;
  return place(c, { from, to, insert: text }, from + text.length, user);
}
function backspace(c: Controller): boolean {
  const v = c.view, { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head), t = textStart(state, l); if (!s.empty || s.head > t) return false;
  const up = neighbour(state, l.from, -1), sub = !!subMark(state, l), bare = t === l.to;
  if (!up) { // the first line of a zoomed branch; a subline's item is the heading
    if (sub) { if (bare) place(c, { from: l.from - 1, to: l.to }, l.from - 1, "delete.backward"); c.props.onUp?.(); } return true;
  }
  // A subline and an item never run together: the caret only goes up. An empty one goes.
  if (!bare && sub !== !!subMark(state, up)) return caretTo(c, up.to);
  // Its dates go to the end of what it joins.
  const ue = textEnd(state, up), me = textEnd(state, l);
  if (ue < up.to) { edit(v, { from: ue, to: l.to, insert: state.sliceDoc(t, me) + joinDates(state.sliceDoc(ue, up.to), state.sliceDoc(me, l.to)) }, ue, "delete.backward"); return true; }
  edit(v, { from: up.to, to: t }, up.to, "delete.backward"); return true;
}
function del(c: Controller): boolean {
  const d = dateAhead(c); if (d) { edit(c.view, { from: d.from, to: d.to }, d.from, "delete.forward"); return true; } // the first of its dates goes
  const v = c.view, { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head); if (!s.empty || s.head !== l.to) return false;
  const down = neighbour(state, l.from, 1); if (!down) return true;
  const sub = !!subMark(state, l), t = textStart(state, down);
  if (sub !== !!subMark(state, down) && down.to > t) { if (sub && textStart(state, l) === l.to) place(c, { from: l.from, to: l.to + 1 }, l.from + t - down.from, "delete.forward"); return true; }
  edit(v, { from: l.to, to: t }, l.to, "delete.forward"); return true;
}
/** Deleting by word or to the line's end stops where a subline meets an item, as one character does. */
function edge(c: Controller, dir: -1 | 1): boolean {
  const { state } = c.view, l = state.doc.lineAt(state.selection.main.head), next = neighbour(state, l.from, dir);
  return (!!subMark(state, l) || (!!next && !!subMark(state, next))) && (dir < 0 ? backspace(c) : del(c));
}
/** To where the words start (then before the ✓) or the end; on a wrapped line, that row's start or end first. */
function boundary(v: EditorView, forward: boolean, extend: boolean): boolean {
  const { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head), t = textStart(state, l), m = CHECK_RE.exec(l.text.slice(t - l.from)), words = t + (m ? m[0].length : 0);
  const row = v.moveToLineBoundary(s, forward).head;
  let to = row;
  if (!forward && (row <= t || row === s.head)) to = s.head > words || s.head < t ? words : s.head === words && words > t ? t : row <= t ? t : words;
  if (forward && row === s.head) to = l.to;
  v.dispatch({ selection: extend ? EditorSelection.range(s.anchor, to) : EditorSelection.cursor(to), scrollIntoView: true, userEvent: "select" }); return true;
}
/** Where the caret is, so it can be put back on the same character after its line moves or gains a ✓. */
const here = (c: Controller) => { const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head); return { line: l.number - 1, fromEnd: l.to - s.head }; };

export function check(c: Controller, lines = selectedLines(c.view.state)): boolean {
  const at = here(c), { rows, lines: L, doc } = c.page(c.view.state), one = lines.length === 1 ? itemOf(L, lines[0]) : -1;
  // On a line that asks "done?", this is the answer.
  if (one >= 0 && rows[one]?.parts.some((p) => p.k === "ask")) { c.run({ do: "answer", docId: doc.id, key: L[one].key, with: "done" }, () => at); return true; }
  c.run({ do: "check", docId: doc.id, lines }, () => at); return true;
}
export function move(c: Controller, dir: -1 | 1): boolean {
  const at = here(c), first = selectedLines(c.view.state)[0]; if (first == null) return true;
  const line = itemOf(c.page(c.view.state).lines, first); if (line === c.root) return true;
  const off = at.line - line;
  c.run({ do: "move", docId: c.docId, line, dir }, (r) => (r.line == null ? null : { line: r.line + off, fromEnd: at.fromEnd })); return true;
}
export function zoomIn(c: Controller, line = c.caretLine()): boolean {
  const { lines: L } = c.page(c.view.state), n = itemOf(L, line), l = L[n]; if (l && n !== c.root && l.type !== "blank" && l.type !== "code") c.zoom(l.key); return true;
}
export function zoomOut(c: Controller): boolean {
  const L = c.core.lines(c.doc), r = c.root; if (r == null || !L[r]) return false;
  c.zoom(L[r].parent >= 0 ? L[L[r].parent].key : null, r); return true;
}
/** ⌥⌘.: fold or unfold the line. On one with nothing under it, the line it's in, and the caret goes up to that. */
export function foldKey(c: Controller): boolean {
  const { state } = c.view, { lines: L } = c.page(state), at = L[itemOf(L, state.doc.lineAt(state.selection.main.head).number - 1)]; if (!at) return true;
  const l = at.kids && at.line !== c.root ? at : L[at.parent]; if (!l || l.line === c.root) return true;
  if (l !== at) caretTo(c, state.doc.line(l.line + 1).to);
  return toggleFold(c, l.line);
}
/** What a bullet's menu does with its line, and what's under it. Deleting says what went, and how to take it back. */
export function lineOp(c: Controller, line: number, what: LineOp): LineDone | void {
  const { state } = c.view, { lines: L, doc } = c.page(state), l = L[itemOf(L, line)]; if (!l) return; const n = l.line, a = state.doc.line(n + 1), b = state.doc.line(l.end + 1);
  // The caret goes to the line first, as if you'd used its key there.
  if (what === "start") { c.focusLine(n); c.run({ do: "start", docId: c.docId, line: n }); }
  else if (what === "check") { c.focusLine(n); check(c, [n]); }
  else if (what === "open") zoomIn(c, n); else if (what === "fold") toggleFold(c, n); else if (what === "subline") openSub(c, n);
  else if (what === "duplicate") place(c, { from: b.to, insert: `\n${state.sliceDoc(a.from, b.to)}` }, b.to + 1 + a.length);
  else {
    const r = c.core.state.run, on = r && r.phase !== "ready" && r.phase !== "done" && r.docId === doc.id ? (r.kind === "plan" ? r.curKey : r.taskKey) : null;
    if (on && L.some((x) => x.line >= n && x.line <= l.end && x.key === on)) return { note: "It’s running. Finish or end it first." };
    const up = neighbour(state, a.from, -1), from = a.from ? a.from - 1 : 0, to = a.from ? b.to : Math.min(b.to + 1, state.doc.length), under = l.end - n;
    place(c, { from, to }, up ? textEnd(state, up) : from, "delete"); c.view.focus();
    const docId = c.docId, now = c.doc.text;
    return { note: under ? `Deleted, with ${under} line${under === 1 ? "" : "s"} under it` : "Deleted", undo: () => c.docId === docId && c.doc.text === now && undo(c.view) };
  }
  c.view.focus();
}
export function toggleFold(c: Controller, line: number) { const { lines: L } = c.page(c.view.state), l = L[itemOf(L, line)]; if (l?.kids && l.line !== c.root) c.run({ do: "fold", docId: c.docId, key: l.key }); return true; }

function wrap(v: EditorView, mk: string): boolean {
  const { state } = v, { from: a, to: b } = state.selection.main, sel = state.sliceDoc(a, b), n = mk.length; if (sel.includes("\n")) return true;
  const at = (x: number, y: number) => state.sliceDoc(Math.max(0, x), y), put = (from: number, to: number, insert: string, x: number, y: number) => v.dispatch({ changes: { from, to, insert }, selection: { anchor: x, head: y }, annotations: own("input") });
  if (a >= n && at(a - n, a) === mk && at(b, b + n) === mk && (mk !== "*" || (at(a - 2, a - 1) !== "*" && at(b + 1, b + 2) !== "*"))) put(a - n, b + n, sel, a - n, b - n);
  else if (sel.length > 2 * n && sel.startsWith(mk) && sel.endsWith(mk)) put(a, b, sel.slice(n, -n), a, b - 2 * n);
  else put(a, b, mk + sel + mk, a + n, b + n);
  return true;
}
const MDLINK = /\[([^[\]\n]*)\]\(([^\s)]*)\)/g;
/** The selection becomes a link's words, or its address if it is one; in a link already, the address is selected.
 *  With nothing selected and no link here, the key is left for whoever else wants it (the palette). */
function link(v: EditorView, always = false): boolean {
  const { state } = v, { from: a, to: b, empty } = state.selection.main, l = state.doc.lineAt(a), sel = state.sliceDoc(a, b); if (b > l.to) return true;
  for (const m of l.text.matchAll(MDLINK)) { const x = l.from + m.index; if (a < x || b > x + m[0].length) continue; const u = x + m[0].lastIndexOf("(") + 1; v.dispatch({ selection: { anchor: u, head: x + m[0].length - 1 } }); return true; }
  if (empty && !always) return false;
  if (/^(?:https?:\/\/|www\.)\S+$/i.test(sel)) edit(v, { from: a, to: b, insert: `[](${sel})` }, a + 1); else edit(v, { from: a, to: b, insert: `[${sel}]()` }, a + sel.length + 3);
  return true;
}

// ─── The number on a line ───
export interface Num { from: number; to: number; value: number; unit: "m" | "h" | "p" }
export function numberOn(c: Controller, line: number): Num | null {
  const { state } = c.view, { doc, lines } = c.page(state); if (line < 0 || line >= state.doc.lines) return null;
  const l = state.doc.line(line + 1), t = c.core.tokens(l.text, doc.kind, lines[line]).find((x) => /(?:^| )hl-num(?: |$)/.test(x.cls)); if (!t) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(\p{L}*|🍅)/u.exec(l.text.slice(t.from, t.to)); if (!m) return null;
  const u = m[2].toLowerCase(), unit = !u ? defaultUnit(doc.kind, !!lines[line]?.isBreak) : u[0] === "h" ? "h" : u[0] === "m" ? "m" : "p";
  return { from: l.from + t.from, to: l.from + t.from + m[1].length, value: +m[1], unit };
}
/** One notch up or down. A line with no number gets one: a pomodoro's worth, in the page's own unit. */
export function step(c: Controller, dir: 1 | -1): boolean {
  const { view } = c, { state } = view, line = state.doc.lineAt(state.selection.main.head), n = numberOn(c, line.number - 1);
  if (n) { const v = String(stepNumber(n.value, n.unit, dir)); if (+v !== n.value) view.dispatch({ changes: { from: n.from, to: n.to, insert: v }, annotations: Transaction.userEvent.of("input.type.compose") }); return true; }
  const l = c.page(state).lines[line.number - 1]; if (dir < 0 || !l || l.type !== "note" || !line.text.trim()) return true;
  const start = c.doc.kind === "plan" && !l.isBreak ? c.core.state.settings.pomo : 1, e = textEnd(state, line), words = line.text.slice(0, e - line.from).replace(/\s*[-–—:]?\s*$/, ""), insert = ` - ${start}`;
  edit(view, { from: line.from + words.length, to: e, insert }, line.from + words.length + insert.length); return true;
}
function mark(c: Controller, ch: "?" | "#" | "!"): boolean {
  if (ch === "!" && dateLines(c)) return true;
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.from), start = s.from <= textStart(state, l), gap = !start && !/[\s(]$/.test(state.sliceDoc(l.from, s.from)), add = (gap ? " " : "") + ch + (ch === "?" && start ? " " : "");
  c.view.dispatch({ changes: { from: s.from, to: s.to, insert: add }, selection: { anchor: s.from + add.length }, scrollIntoView: true, userEvent: "input.type" }); return true;
}

export function runCommand(c: Controller, name: EditorCommand): boolean {
  const v = c.view;
  switch (name) {
    case "indent": return indent(c, 1);
    case "outdent": return indent(c, -1);
    case "up": return move(c, -1);
    case "down": return move(c, 1);
    case "check": return check(c);
    case "more": return step(c, 1);
    case "less": return step(c, -1);
    case "dash": return dash(c);
    case "question": return mark(c, "?");
    case "tag": return mark(c, "#");
    case "date": return mark(c, "!");
    case "zoomIn": return zoomIn(c);
    case "zoomOut": return zoomOut(c);
    case "fold": return toggleFold(c, c.caretLine());
    case "subline": return subKey(c);
    case "bold": return wrap(v, "**");
    case "italic": return wrap(v, "*");
    case "code": return wrap(v, "`");
    case "link": return link(v, true);
    case "undo": return undo(v);
    case "redo": return redo(v);
  }
}

/** Up from the first row goes to the heading, when there's one above (a zoomed line's). */
function above(c: Controller): boolean {
  const { view } = c, { state } = view, s = state.selection.main, first = shownSpan(state).from; if (!c.props.onUp || !s.empty || state.doc.lineAt(s.head).from !== state.doc.lineAt(first).from) return false;
  if (view.moveToLineBoundary(s, false).head > textStart(state, state.doc.lineAt(first))) return false;
  c.props.onUp(); return true;
}
/** Right from where the words end goes past the dates, to the next line. */
function pastDates(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head); if (!s.empty || s.head === l.to || s.head !== textEnd(state, l)) return false;
  const down = neighbour(state, l.from, 1); return down ? caretTo(c, textStart(state, down)) : true;
}
/** Deleting to the end of a line takes its words, not its dates. */
function cutWords(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head), e = textEnd(state, l); if (!s.empty || e === l.to || s.head >= e) return false;
  edit(c.view, { from: s.head, to: e }, s.head, "delete.forward"); return true;
}
/** Down from the last row goes to what came due, when it's there. */
function below(c: Controller): boolean {
  const { view } = c, { state } = view, s = state.selection.main, last = shownSpan(state).to, l = state.doc.lineAt(s.head); if (!c.props.onDown || !s.empty || l.to !== state.doc.lineAt(last).to) return false;
  const a = view.coordsAtPos(s.head), b = view.coordsAtPos(textEnd(state, l)); return !!a && !!b && Math.abs(a.bottom - b.bottom) < 4 && c.props.onDown();
}
export function keys(c: Controller): KeyBinding[] {
  const ask = (k: "up" | "down" | "pick" | "close") => c.suggestKey(k);
  return [
    { key: "ArrowUp", run: () => ask("up") || above(c) }, { key: "ArrowDown", run: () => ask("down") || below(c) },
    { key: "ArrowRight", run: () => pastDates(c) }, { mac: "Ctrl-f", run: () => pastDates(c) }, { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: () => pastDates(c) },
    { key: "Enter", run: () => ask("pick") || enter(c), shift: () => subKey(c) },
    { key: "Escape", run: () => ask("close") },
    { key: "Tab", run: () => ask("pick") || tab(c), shift: () => indent(c, -1), preventDefault: true },
    { key: "Alt-Tab", run: () => indent(c, 1) },
    { key: "Backspace", run: () => backspace(c) }, { key: "Shift-Backspace", run: (v) => backspace(c) || deleteChar(v, false) }, { key: "Delete", run: () => del(c) },
    { key: "Mod-Backspace", mac: "Alt-Backspace", run: () => edge(c, -1) }, { key: "Mod-Delete", mac: "Alt-Delete", run: () => edge(c, 1) }, { mac: "Mod-Delete", run: () => cutWords(c) || edge(c, 1) }, { mac: "Ctrl-k", run: () => cutWords(c) || edge(c, 1) }, { mac: "Ctrl-h", run: () => edge(c, -1) }, { mac: "Ctrl-d", run: () => edge(c, 1) },
    { mac: "Cmd-Backspace", run: (v) => backspace(c) || cutToStart(v) },
    { key: "Home", run: (v) => boundary(v, false, false), shift: (v) => boundary(v, false, true), preventDefault: true },
    { key: "End", run: (v) => boundary(v, true, false), shift: (v) => boundary(v, true, true), preventDefault: true },
    { mac: "Cmd-ArrowLeft", run: (v) => boundary(v, false, false), shift: (v) => boundary(v, false, true), preventDefault: true },
    { mac: "Cmd-ArrowRight", run: (v) => boundary(v, true, false), shift: (v) => boundary(v, true, true), preventDefault: true },
    { key: "Shift-Alt-ArrowUp", run: () => move(c, -1), preventDefault: true }, { key: "Shift-Alt-ArrowDown", run: () => move(c, 1), preventDefault: true },
    { key: "Mod-Shift-Enter", run: () => check(c), preventDefault: true },
    { key: "Mod-.", run: () => zoomIn(c), preventDefault: true }, { key: "Mod-Alt-.", run: () => foldKey(c), preventDefault: true }, { key: "Mod-Shift-.", run: () => zoomOut(c) || true, preventDefault: true }, { key: "Mod->", run: () => zoomOut(c) || true },
    { key: "Mod-b", run: (v) => wrap(v, "**"), preventDefault: true }, { key: "Mod-i", run: (v) => wrap(v, "*"), preventDefault: true },
    { key: "Mod-e", run: (v) => wrap(v, "`"), preventDefault: true }, { key: "Mod-k", run: (v) => link(v) },
    { key: "Mod-Shift-z", run: redo, preventDefault: true },
  ];
}
function cutToStart(v: EditorView): boolean {
  const s = v.state.selection.main, l = v.state.doc.lineAt(s.head), t = textStart(v.state, l); if (!s.empty) return deleteLineBoundaryBackward(v);
  const row = Math.max(t, v.moveToLineBoundary(s, false).head); if (row < s.head) edit(v, { from: row, to: s.head }, row, "delete.backward"); return true;
}

// ─── The clipboard ───
// Copies are the page's plain text, without hidden lines. A copy remembers its kind of page, because a bare number means
// minutes in a plan and pomodoros in a project (docs/MODES.md): pasted into the other kind, it gets its unit written in.
const KIND = "application/x-tempo-kind";
let last: { text: string; kind: Kind } | null = null;
function shownText(state: EditorState): string {
  const s = state.selection.main, h = state.field(hiddenField), out: string[] = [];
  for (let n = state.doc.lineAt(s.from).number; n <= state.doc.lines; n++) {
    const l = state.doc.line(n); if (l.from > s.to) break; if (hiddenAt(h, l.from)) continue;
    // Starting at a line's text takes its indentation too when more lines follow, so the shape survives.
    const from = Math.max(l.from, s.from), whole = from <= textStart(state, l) && s.to > l.to ? l.from : from;
    out.push(dedent(l.text.slice(whole - l.from, Math.min(l.to, s.to) - l.from), whole === l.from ? h.pad : 0));
  }
  return out.join("\n").replace(/\n[ \t]+$/, "\n");
}
export function withUnits(c: Controller, text: string, from: Kind, to: Kind): string {
  if (from === to) return text;
  const L = c.core.lines({ ...c.doc, id: "", kind: from, text });
  return text.split("\n").map((raw, i) => {
    if (L[i]?.type !== "task" && L[i]?.type !== "group") return raw;
    const a = defaultUnit(from, !!L[i].isBreak); return a === defaultUnit(to, !!L[i].isBreak) ? raw : onSize(raw, (s) => s.replace(/(\d+(?:\.\d+)?)(\.?\s*)$/, `$1${a}$2`));
  }).join("\n");
}
export const clipboard = (c: Controller) => {
  const copy = (e: ClipboardEvent, v: EditorView) => {
    if (v.state.selection.main.empty || !e.clipboardData) return false;
    const text = shownText(v.state), kind = c.doc.kind; e.preventDefault(); e.clipboardData.setData("text/plain", text);
    try { e.clipboardData.setData(KIND, kind); } catch { /* a browser that won't hold it: `last` still does */ }
    last = { text, kind }; return true;
  };
  return EditorView.domEventHandlers({
    copy,
    cut: (e, v) => { if (!copy(e, v)) return false; const { from, to } = v.state.selection.main; edit(v, { from, to }, from, "delete.cut"); return true; },
    paste: (e, v) => {
      let t = e.clipboardData?.getData("text/plain"); if (!t) return false; e.preventDefault();
      t = t.replace(/\r\n?/g, "\n");
      const kind = (e.clipboardData!.getData(KIND) || (last?.text === t ? last.kind : "")) as Kind | ""; if (kind) t = withUnits(c, t, kind, c.doc.kind);
      const { state } = v, s = state.selection.main, pad = " ".repeat(state.field(hiddenField).pad), on = state.doc.lineAt(s.from), sub = subMark(state, on) && s.to <= on.to, atStart = !sub && s.from <= textStart(state, on);
      // Into a subline, every line is one more of it.
      if (sub && t.includes("\n")) { const ps = t.split("\n").map((x) => x.trim().replace(SUB_RE, "")).filter(Boolean); return ps.length ? putInSub(c, ps, false, "input.paste") : true; }
      const text = t.split("\n").map((l, i) => (i || atStart ? (i ? pad : "") + leadOf(l).replace(/\t/g, "  ") + l.trimStart() : l)).join("\n");
      edit(v, { from: s.from, to: s.to, insert: text }, s.from + text.length, "input.paste"); return true;
    },
  });
};
