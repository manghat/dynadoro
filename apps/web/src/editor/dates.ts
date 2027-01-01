// Dates on a line (docs/PRODUCT.md "Dates"): drawn as chips after its words, where the caret stops, and the picker while
// you type `!` and a day. The same rules as the Mac app's; the thinking is in web/dates/core.js.
import { Days, codeFences, cutDates, readDates, writeDates, type Chip, type DateKind, type Dates, type Doc, type Token } from "@dynadoro/core";
import { isolateHistory } from "@codemirror/commands";
import { Transaction, type EditorState } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";
import type { InlineDate } from "../shell/ports";
import type { Controller } from "./controller";
import { selectedLines } from "./commands";
import { structural, subMark, textEnd } from "./hidden";

const today = () => Days.day(new Date().toLocaleDateString("en-CA"));
export const isDate = (t: Token) => /^hl-date\b/.test(t.cls);

// ─── Where a line's words end ───
const fences = new WeakMap<object, Record<number, unknown>>();
/** Before its dates, if it has some. The caret stops there, so what you type goes in front of them. */
export function wordsEnd(c: Controller, state: EditorState, l: { from: number; to: number; number: number; text: string }): number {
  if (!l.text.includes("!")) return l.to;
  const b = c.bang; if (b && b.from >= l.from && b.to <= l.to) return b.to; // the date being typed: the caret is in it
  const tail = cutDates(l.text)[1]; if (!tail || subMark(state, l)) return l.to;
  let F = fences.get(state.doc); if (!F) { const t = state.doc.toString(); fences.set(state.doc, (F = /```|~~~/.test(t) ? codeFences(t.split("\n")) : {})); }
  if (F![l.number - 1] || !c.core.tokens(l.text, c.doc.kind).some(isDate)) return l.to;
  return l.to - tail.length + /^\s*/.exec(tail)![0].length - 1;
}

// ─── Chips ───
export class ChipWidget extends WidgetType {
  constructor(readonly i: Chip) { super(); }
  eq(o: ChipWidget) { return o.i.label === this.i.label && o.i.cls === this.i.cls && o.i.title === this.i.title; }
  toDOM() {
    const el = document.createElement("span"); el.className = this.i.cls; el.dataset.k = this.i.k; el.dataset.l = this.i.label; el.setAttribute("role", "button"); el.setAttribute("aria-label", this.i.title || this.i.label);
    el.title = `${this.i.title ? `${this.i.title}. ` : ""}Click to change, drag up or down to move it`; return el;
  }
  ignoreEvent() { return true; }
}

// ─── A date being typed ───
/** From the `!` to the caret. It goes as soon as what's typed can't be a date, so a `!` in a sentence stays one. */
export interface Bang { from: number; to: number; line: number; q: string; id: string; held: Doc; side: InlineDate }

/** The line without the words being typed. */
const bare = (raw: string, b: { q: string }, end: number) => raw.slice(0, end - b.q.length - 1).trimEnd() + raw.slice(end);
export class DateTyping {
  bang: Bang | null = null; private off = "";
  constructor(private c: Controller) {}

  /** After a change, before it's drawn. Only typing opens it: not undo, and not putting the caret back in old words. */
  look(state: EditorState, typed: boolean) {
    const was = this.bang, { c } = this, s = state.selection.main; this.bang = null;
    const b = c.props.dates && s.empty && (was || typed) ? this.find(state, s.head) : null;
    if (!b) { if (was) { c.core.draftDates(null); } return; }
    this.bang = b;
  }
  private find(state: EditorState, head: number): Bang | null {
    const { c } = this, l = state.doc.lineAt(head), m = /(?:^|\s)!(?!\s)([^!]*|![^!]*)$/.exec(l.text.slice(0, head - l.from)); if (!m) { this.off = ""; return null; }
    const q = m[1]!, from = head - q.length - 1, line = l.number - 1, d = c.doc;
    if (subMark(state, l) || !/^(\s|$)/.test(l.text.slice(head - l.from)) || this.off === `${d.id}:${line}:${from - l.from}` || !Days.readDate(q, today())) return null;
    const text = state.doc.toString(), raws = text.split("\n"); raws[line] = bare(l.text, { q }, head - l.from);
    const held: Doc = { ...d, text: raws.join("\n"), progress: { ...d.progress } };
    // What was logged under the line's own name still counts while the words are there.
    const key = c.core.lines({ ...d, text })[line]?.key, own = c.core.lines(held)[line]; if (!own || own.type === "code") return null;
    if (key && own.key !== key && d.progress[key]) held.progress[own.key] = d.progress[key]!;
    c.core.draftDates(held); c.core.dates.index(); const x = c.core.dates.at(d.id, line); if (!x) { c.core.draftDates(null); return null; }
    return { from, to: head, line, q, id: x.id, held, side: this.side };
  }
  /** Once it's drawn: the picker follows the words. */
  show() {
    const { dates } = this.c.props; if (!dates) return;
    if (this.bang && this.c.view.hasFocus) dates.typing(this.bang.id, this.bang.q, this.bang.side); else dates.stop();
  }
  stop(quiet = false) { if (!this.bang) return; this.bang = null; this.c.core.draftDates(null); this.c.props.dates?.stop(); if (!quiet) this.c.refresh(); }
  private side: InlineDate = {
    rect: () => { const at = this.bang && this.c.view.coordsAtPos(this.bang.from, 1); return at ? new DOMRect(at.left, at.top, 0, at.bottom - at.top) : null; },
    type: (q) => { const b = this.bang; if (b) this.c.view.dispatch({ changes: { from: b.from + 1, to: b.to, insert: q }, selection: { anchor: b.from + 1 + q.length }, userEvent: "input.type" }); },
    set: (dates) => {
      const b = this.bang, { view } = this.c; if (!b) return; const l = view.state.doc.line(b.line + 1), [body, tail] = cutDates(bare(l.text, b, b.to - l.from)), words = body.trimEnd(), now = words + writeDates({ ...readDates(tail), ...dates } as Dates);
      this.stop(true);
      view.dispatch({ changes: { from: l.from, to: l.to, insert: now }, selection: { anchor: l.from + words.length }, scrollIntoView: true, annotations: [structural.of(true), Transaction.userEvent.of("input"), isolateHistory.of("full")] }); view.focus();
    },
    // Esc leaves the words as they are, and they aren't asked about again.
    off: () => { const b = this.bang; if (!b) return; this.off = `${this.c.docId}:${b.line}:${b.from - this.c.view.state.doc.line(b.line + 1).from}`; this.stop(); },
  };
}

/** `!` with several lines selected is for all of them; a line under another selected one goes along with it. */
export function dateLines(c: Controller): boolean {
  const { state } = c.view, E = c.core.dates, lines = selectedLines(state); if (!c.props.dates || lines.length < 2) return false;
  E.index(); const xs = lines.map((n) => E.at(c.docId, n)).filter((x) => !!x), has = new Set(xs);
  const ids = xs.filter((x) => { for (let p = x.parent; p; p = p.parent) if (has.has(p)) return false; return !E.isDone(x); }).map((x) => x.id); if (!ids.length) return false;
  const at = c.view.coordsAtPos(state.doc.line(lines[lines.length - 1]! + 1).from, 1); c.props.dates.open(ids, { anchor: at ? new DOMRect(at.left, at.top, 0, at.bottom - at.top) : c.host.getBoundingClientRect() });
  return true;
}
export const typeBang = (c: Controller) => EditorView.inputHandler.of((_view, _from, _to, text) => text === "!" && dateLines(c));

// ─── A chip under the pointer ───
const chipLine = (c: Controller, el: HTMLElement) => c.view.state.doc.lineAt(c.view.posAtDOM(el)).number - 1;
/** The date on a chip, in the picker. */
export function openChip(c: Controller, el: HTMLElement): boolean {
  const E = c.core.dates, k = el.dataset.k as DateKind; E.index(); const x = E.at(c.docId, chipLine(c, el)); if (!x || x[k] == null || !c.props.dates) return false;
  c.props.dates.open([x.id], { anchor: el.getBoundingClientRect(), q: k === "every" ? `every ${x.every}` : k === "time" ? Days.ampm(x.time!) : (k === "by" ? "by " : "") + E.typed(x[k]!) }); return true;
}
/** A click opens it; pressing and dragging turns it, a day (or a quarter of an hour) at a time. */
export function pressChip(c: Controller, el: HTMLElement, e: MouseEvent): void {
  c.typing.stop(); const E = c.core.dates, k = el.dataset.k as DateKind; E.index();
  const x = E.at(c.docId, chipLine(c, el)), text = c.doc.text, y0 = e.clientY, label = el.dataset.l; if (!x || x[k] == null) return;
  let n = 0, on = false;
  const to = (): Day | string => { if (k !== "time") return Math.max(E.T, (x[k] as Day) + n); const [h, m] = x.time!.split(":").map(Number) as [number, number], t = Math.max(0, Math.min(1425, h * 60 + m + n * 15)); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  const end = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", esc, true); el.classList.remove("turn"); el.dataset.l = label; };
  const move = (m: MouseEvent) => {
    if (k === "every") return; m.preventDefault(); if (!on && Math.abs(m.clientY - y0) < 6) return; if (!el.isConnected) return end();
    on = true; n = Math.round((m.clientY - y0) / 16); const v = to(); el.classList.add("turn"); el.dataset.l = `${k === "by" ? "by " : ""}${typeof v === "string" ? Days.ampm(v) : Days.dayFull(v)}`;
  };
  const esc = (m: KeyboardEvent) => { if (m.key === "Escape") { m.preventDefault(); m.stopPropagation(); end(); } };
  const up = () => {
    end(); if (c.doc.text !== text) return; if (!on) return void openChip(c, el);
    const v = to(); if (v === x[k]) return; E.index(); const out = E.rewrite([{ id: x.id, set: { [k]: v } }])[0]; if (out) c.run({ do: "pages", edits: [{ docId: c.docId, text: out.text }] });
  };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", esc, true);
}
type Day = number;

// ─── Joining and deleting around dates ───
/** The first date after the caret, when the caret is where the words end. */
export function dateAhead(c: Controller): { from: number; to: number } | null {
  const { state } = c.view, s = state.selection.main, l = state.doc.lineAt(s.head), e = textEnd(state, l); if (!s.empty || s.head !== e || e === l.to) return null;
  const t = c.core.tokens(l.text, c.doc.kind).find(isDate); return t ? { from: e, to: l.from + t.to } : null;
}
/** Two lines run together keep both lines' dates, at the end; the upper one's win. */
export const joinDates = (upper: string, lower: string) => writeDates({ ...readDates(lower), ...readDates(upper) });
