// The keys, as in docs/OUTLINE.md "Interactions". Each works on the page's text; moves, checks and folds go through the
// core, which carries logged pomodoros and a running timer along with the line.
import { deleteCharBackward, deleteLineBoundaryBackward, isolateHistory, redo, undo } from "@codemirror/commands";
import { EditorSelection, Transaction, type ChangeSpec, type EditorState } from "@codemirror/state";
import { EditorView, type KeyBinding } from "@codemirror/view";
import type { Kind, Line } from "@dynadoro/core";
import type { Controller } from "./controller";
import { hiddenAt, hiddenField, neighbour, shownSpan, structural, textStart } from "./hidden";
import { BOX_RE, CHECK_RE, columns, dedent, defaultUnit, leadOf, stepNumber } from "./text";

export type EditorCommand = "indent" | "outdent" | "up" | "down" | "check" | "more" | "less" | "dash" | "question" | "tag" | "zoomIn" | "zoomOut" | "fold"
  | "bold" | "italic" | "code" | "link" | "undo" | "redo";

const own = (user: string) => [Transaction.userEvent.of(user), isolateHistory.of("full" as const)];
const edit = (v: EditorView, changes: ChangeSpec, caret: number, user = "input") => v.dispatch({ changes, selection: { anchor: caret }, scrollIntoView: true, annotations: own(user) });
/** Page lines the selection covers, skipping hidden ones. A selection ending at a line's start doesn't take that line. */
export function selectedLines(state: EditorState): number[] {
  const s = state.selection.main, h = state.field(hiddenField), a = state.doc.lineAt(s.from), out: number[] = [];
  let b = state.doc.lineAt(s.to); if (!s.empty && b.from > a.from && s.to <= textStart(b)) b = state.doc.line(b.number - 1);
  for (let n = a.number; n <= b.number; n++) if (!hiddenAt(h, state.doc.line(n).from)) out.push(n - 1);
  return out;
}

export function indent(c: Controller, dir: 1 | -1, dropDash = false): boolean {
  const { view } = c, { state } = view, { lines: L, doc } = c.page(state), pad = state.field(hiddenField).pad, seen = new Set<number>(), tops: number[] = [], changes: { from: number; to?: number; insert?: string }[] = [];
  for (const f of selectedLines(state)) {
    const l = L[f]; if (!l || l.type === "blank" || seen.has(f)) continue;
    const by = dir > 0 ? 2 : Math.min(2, l.ind - pad); if (by <= 0) continue;
    tops.push(f);
    for (let j = f; j <= l.end; j++) {
      if (seen.has(j)) continue; seen.add(j);
      const x = state.doc.line(j + 1); if (!x.text.trim()) continue;
      if (dir > 0) changes.push({ from: x.from, insert: "  " }); else changes.push({ from: x.from, to: x.from + x.length - dedent(x.text, by).length });
    }
  }
  if (dropDash) { const x = state.doc.lineAt(state.selection.main.head), m = /\s*[-–—:]\s*$/.exec(x.text); if (m) changes.push({ from: x.from + m.index, to: x.to }); }
  if (!changes.length) return true;
  view.dispatch({ changes, annotations: [structural.of(true), ...own("input.indent")], scrollIntoView: true });
  // Indenting under a folded line opens it, so the line doesn't vanish.
  if (dir > 0) for (const f of tops) { const now = c.core.lines(c.doc), p = now[f]?.parent ?? -1; if (p >= 0 && doc.folded[now[p].key]) c.run({ do: "fold", docId: doc.id, key: now[p].key, on: false }); }
  return true;
}
const looksDone = (c: Controller, line: number) => { const l = c.page(c.view.state).lines[line]; return !!l && (l.type === "task" || l.type === "group" || l.type === "q" || l.type === "comment" || l.type === "code"); };
function tab(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head), end = s.empty && !state.sliceDoc(s.head, l.to).trim();
  if (s.empty && !l.text.trim()) { edit(c.view, { from: s.head, insert: "  " }, s.head + 2); return true; }
  if (end && /\S\s+[-–—:]\s*$/.test(l.text) && !looksDone(c, l.number - 1)) return indent(c, 1, true);
  if (end && !/[-–—:]\s*$/.test(l.text) && !looksDone(c, l.number - 1)) return dash(c);
  return indent(c, 1);
}
/** " - ", ready for a number: the quickest way to give a line a length. */
function dash(c: Controller): boolean {
  const { state } = c.view, s = state.selection.main, before = state.sliceDoc(Math.max(0, s.from - 1), s.from), l = state.doc.lineAt(s.from), add = s.from <= textStart(l) ? "- " : before === " " ? "- " : " - ";
  edit(c.view, { from: s.from, to: s.to, insert: add }, s.from + add.length); return true;
}
function enter(c: Controller): boolean {
  const { view } = c, { state } = view, s = state.selection.main, l = state.doc.lineAt(s.from), lead = leadOf(l.text), body = l.text.slice(lead.length), t = l.from + lead.length, h = state.field(hiddenField);
  // On an empty indented line it steps out a level.
  if (s.empty && !body && columns(lead) > h.pad) { const to = " ".repeat(Math.max(h.pad, columns(lead) - 2)); edit(view, { from: l.from, to: l.to, insert: to }, l.from + to.length); return true; }
  // Before the text: a line opens above, and the caret stays on the text.
  if (s.empty && s.from <= t && body) { edit(view, { from: l.from, insert: lead + "\n" }, l.from + lead.length * 2 + 1); return true; }
  const { lines: L, doc } = c.page(state), pl: Line | undefined = L[l.number - 1], code = pl?.type === "code";
  let next = lead;
  if (s.empty && !state.sliceDoc(s.from, l.to).trim() && pl?.kids && !doc.folded[pl.key]) {
    // On a parent whose lines show, the new line is its first child.
    const n = neighbour(state, l.from, 1), below = l.number < state.doc.lines && hiddenAt(h, l.to + 1);
    if (n && !below && n.number - 1 <= pl.end) next = leadOf(n.text); else if (below) next = lead + "  ";
  }
  if (!code && s.empty && s.from === l.to && /^(?:[-*+•]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)$/.test(body)) { edit(view, { from: t, to: l.to }, t); return true; }
  const fence = !code && s.empty && s.from === l.to && /^(`{3,}|~{3,})[^`]*$/.exec(body);
  if (fence) { edit(view, { from: s.from, insert: `\n${lead}\n${lead}${fence[1]}` }, s.from + 1 + lead.length); return true; }
  if (!code && next === lead) {
    const box = BOX_RE.exec(body), li = /^([-*+•])\s+\S/.exec(body.replace(CHECK_RE, "")), num = /^(\d+)([.)])\s+\S/.exec(body);
    if (box) next += body.slice(0, box[0].indexOf("[")) + "[ ] "; else if (li) next += li[1] + " "; else if (num) next += `${+num[1] + 1}${num[2]} `;
  }
  // A split before a space starts the new line on the word.
  const last = state.doc.lineAt(s.to); let to = s.to; while (to < last.to && /[ \t]/.test(state.sliceDoc(to, to + 1))) to++;
  view.dispatch({ changes: { from: s.from, to, insert: "\n" + next }, selection: { anchor: s.from + 1 + next.length }, scrollIntoView: true, annotations: own("input") });
  return true;
}
function backspace(v: EditorView): boolean {
  const { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head); if (!s.empty || s.head > textStart(l)) return false;
  const up = neighbour(state, l.from, -1); if (!up) return true;
  edit(v, { from: up.to, to: textStart(l) }, up.to, "delete.backward"); return true;
}
function del(v: EditorView): boolean {
  const { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head); if (!s.empty || s.head !== l.to) return false;
  const down = neighbour(state, l.from, 1); if (!down) return true;
  edit(v, { from: l.to, to: textStart(down) }, l.to, "delete.forward"); return true;
}
/** To where the words start (then before the ✓) or the end; on a wrapped line, that row's start or end first. */
function boundary(v: EditorView, forward: boolean, extend: boolean): boolean {
  const { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head), t = textStart(l), m = CHECK_RE.exec(l.text.slice(t - l.from)), words = t + (m ? m[0].length : 0);
  const row = v.moveToLineBoundary(s, forward).head;
  let to = row;
  if (!forward && (row <= t || row === s.head)) to = s.head > words || s.head < t ? words : s.head === words && words > t ? t : row <= t ? t : words;
  if (forward && row === s.head) to = l.to;
  v.dispatch({ selection: extend ? EditorSelection.range(s.anchor, to) : EditorSelection.cursor(to), scrollIntoView: true, userEvent: "select" }); return true;
}
/** Where the caret is, so it can be put back on the same character after its line moves or gains a ✓. */
const here = (c: Controller) => { const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head); return { line: l.number - 1, fromEnd: l.to - s.head }; };

export function check(c: Controller, lines = selectedLines(c.view.state)): boolean {
  const at = here(c), { rows, lines: L, doc } = c.page(c.view.state), one = lines.length === 1 ? lines[0] : -1;
  // On a line that asks "done?", this is the answer.
  if (one >= 0 && rows[one]?.parts.some((p) => p.k === "ask")) { c.run({ do: "answer", docId: doc.id, key: L[one].key, with: "done" }, () => at); return true; }
  c.run({ do: "check", docId: doc.id, lines }, () => at); return true;
}
export function move(c: Controller, dir: -1 | 1): boolean {
  const at = here(c), line = selectedLines(c.view.state)[0]; if (line == null) return true;
  const off = at.line - line;
  c.run({ do: "move", docId: c.docId, line, dir }, (r) => (r.line == null ? null : { line: r.line + off, fromEnd: at.fromEnd })); return true;
}
export function zoomIn(c: Controller, line = c.caretLine()): boolean {
  const l = c.page(c.view.state).lines[line]; if (l && l.type !== "blank" && l.type !== "code") c.zoom(l.key); return true;
}
export function zoomOut(c: Controller): boolean {
  const L = c.core.lines(c.doc), r = c.shot?.root; if (r == null || !L[r]) return false;
  c.zoom(L[r].parent >= 0 ? L[L[r].parent].key : null, r); return true;
}
export function toggleFold(c: Controller, line: number) { const l = c.page(c.view.state).lines[line]; if (l?.kids) c.run({ do: "fold", docId: c.docId, key: l.key }); return true; }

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
  const start = c.doc.kind === "plan" && !l.isBreak ? c.core.state.settings.pomo : 1, words = line.text.replace(/\s*[-–—:]?\s*$/, ""), insert = ` - ${start}`;
  edit(view, { from: line.from + words.length, to: line.to, insert }, line.from + words.length + insert.length); return true;
}
function mark(c: Controller, ch: "?" | "#"): boolean {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.from), start = s.from <= textStart(l), gap = !start && !/[\s(]$/.test(state.sliceDoc(l.from, s.from)), add = (gap ? " " : "") + ch + (ch === "?" && start ? " " : "");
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
    case "zoomIn": return zoomIn(c);
    case "zoomOut": return zoomOut(c);
    case "fold": return toggleFold(c, c.caretLine());
    case "bold": return wrap(v, "**");
    case "italic": return wrap(v, "*");
    case "code": return wrap(v, "`");
    case "link": return link(v, true);
    case "undo": return undo(v);
    case "redo": return redo(v);
  }
}

export function keys(c: Controller): KeyBinding[] {
  const ask = (k: "up" | "down" | "pick" | "close") => c.suggestKey(k);
  return [
    { key: "ArrowUp", run: (v) => ask("up") || headingUp(c, v) }, { key: "ArrowDown", run: () => ask("down") },
    { key: "Enter", run: () => ask("pick") || enter(c), shift: () => enter(c) },
    { key: "Escape", run: (v) => { if (!ask("close")) v.contentDOM.blur(); return true; } },
    { key: "Tab", run: () => ask("pick") || tab(c), shift: () => indent(c, -1), preventDefault: true },
    { key: "Alt-Tab", run: () => indent(c, 1) },
    { key: "Backspace", run: backspace }, { key: "Shift-Backspace", run: (v) => backspace(v) || deleteCharBackward(v) }, { key: "Delete", run: del },
    { mac: "Cmd-Backspace", run: (v) => backspace(v) || cutToStart(v) },
    { key: "Home", run: (v) => boundary(v, false, false), shift: (v) => boundary(v, false, true), preventDefault: true },
    { key: "End", run: (v) => boundary(v, true, false), shift: (v) => boundary(v, true, true), preventDefault: true },
    { mac: "Cmd-ArrowLeft", run: (v) => boundary(v, false, false), shift: (v) => boundary(v, false, true), preventDefault: true },
    { mac: "Cmd-ArrowRight", run: (v) => boundary(v, true, false), shift: (v) => boundary(v, true, true), preventDefault: true },
    { key: "Shift-Alt-ArrowUp", run: () => move(c, -1), preventDefault: true }, { key: "Shift-Alt-ArrowDown", run: () => move(c, 1), preventDefault: true },
    { key: "Mod-Shift-Enter", run: () => check(c), preventDefault: true },
    { key: "Mod-.", run: () => zoomIn(c), preventDefault: true }, { key: "Mod-Shift-.", run: () => zoomOut(c) || true, preventDefault: true }, { key: "Mod->", run: () => zoomOut(c) || true },
    { key: "Mod-b", run: (v) => wrap(v, "**"), preventDefault: true }, { key: "Mod-i", run: (v) => wrap(v, "*"), preventDefault: true },
    { key: "Mod-e", run: (v) => wrap(v, "`"), preventDefault: true }, { key: "Mod-k", run: (v) => link(v) },
    { key: "Mod-Shift-z", run: redo, preventDefault: true },
  ];
}
function cutToStart(v: EditorView): boolean {
  const s = v.state.selection.main, l = v.state.doc.lineAt(s.head), t = textStart(l); if (!s.empty) return deleteLineBoundaryBackward(v);
  const row = Math.max(t, v.moveToLineBoundary(s, false).head); if (row < s.head) edit(v, { from: row, to: s.head }, row, "delete.backward"); return true;
}
/** ↑ on the first row of a zoomed page goes up into its heading. */
function headingUp(c: Controller, v: EditorView): boolean {
  const s = v.state.selection.main; if (c.shot?.root == null || !s.empty || v.state.doc.lineAt(s.head).from !== v.state.doc.lineAt(shownSpan(v.state).from).from) return false;
  if (v.moveVertically(s, false).head < v.state.doc.lineAt(s.head).from || v.coordsAtPos(s.head)!.top - v.coordsAtPos(textStart(v.state.doc.lineAt(s.head)))!.top > 4) return false;
  const t = c.host.closest(".lg")?.querySelector<HTMLTextAreaElement>(".lg-title"); if (!t) return false;
  t.focus(); t.setSelectionRange(t.value.length, t.value.length); return true;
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
    const from = Math.max(l.from, s.from), whole = from <= textStart(l) && s.to > l.to ? l.from : from;
    out.push(dedent(l.text.slice(whole - l.from, Math.min(l.to, s.to) - l.from), whole === l.from ? h.pad : 0));
  }
  return out.join("\n").replace(/\n[ \t]+$/, "\n");
}
export function withUnits(c: Controller, text: string, from: Kind, to: Kind): string {
  if (from === to) return text;
  const L = c.core.lines({ ...c.doc, id: "", kind: from, text });
  return text.split("\n").map((raw, i) => {
    if (L[i]?.type !== "task" && L[i]?.type !== "group") return raw;
    const a = defaultUnit(from, !!L[i].isBreak); return a === defaultUnit(to, !!L[i].isBreak) ? raw : raw.replace(/(\d+(?:\.\d+)?)(\.?\s*)$/, `$1${a}$2`);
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
      const { state } = v, s = state.selection.main, pad = " ".repeat(state.field(hiddenField).pad), atStart = s.from <= textStart(state.doc.lineAt(s.from));
      const text = t.split("\n").map((l, i) => (i || atStart ? (i ? pad : "") + leadOf(l).replace(/\t/g, "  ") + l.trimStart() : l)).join("\n");
      edit(v, { from: s.from, to: s.to, insert: text }, s.from + text.length, "input.paste"); return true;
    },
  });
};
