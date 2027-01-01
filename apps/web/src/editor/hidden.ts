// The page on screen is the page's whole text with some lines not shown: folded, outside the zoom, done and hidden, not
// matching a search. They are only covered by decorations, and `guard` rewrites any edit that would touch them, so what
// you can't see can't be lost by typing (docs/OUTLINE.md, "Interactions").
import { Annotation, EditorSelection, EditorState, Facet, RangeSet, StateEffect, StateField, Transaction, type Text, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { columns, leadOf, subMarks } from "./text";

/** The change came from the core (sync, a button, a structural command): take it as it is. */
export const external = Annotation.define<boolean>();
/** One of our own whole-line edits (indent, the heading), which moves hidden lines along on purpose. */
export const structural = Annotation.define<boolean>();

export interface Range { from: number; to: number }
/** `ranges` cover whole lines, in order and never adjacent. `pad`: the indentation a zoomed branch's lines keep.
 *  `end`: where the zoomed branch ends (or the page). Past it, hidden lines aren't folded under anything here. */
export interface Hidden { ranges: Range[]; pad: number; end: number; deco: DecorationSet; atomic: RangeSet<Decoration> }

const cover = Decoration.replace({ block: true }), gone = Decoration.line({ class: "lg-gone" }), solid = Decoration.mark({});
function build(doc: Text, ranges: Range[], pad: number, end: number): Hidden {
  return {
    ranges, pad, end,
    // An empty line has nothing to cover, so it's collapsed by its class instead.
    deco: Decoration.set(ranges.map((r) => (r.from === r.to ? gone.range(r.from) : cover.range(r.from, r.to)))),
    atomic: RangeSet.of(ranges.filter((r) => r.from > 0 || r.to < doc.length).map((r) => solid.range(Math.max(0, r.from - 1), Math.min(doc.length, r.to + 1)))),
  };
}
export function hiddenRanges(doc: Text, hidden: boolean[]): Range[] {
  const out: Range[] = [];
  for (let i = 0; i < hidden.length && i < doc.lines; i++) {
    if (!hidden[i]) continue;
    let j = i; while (j + 1 < hidden.length && j + 1 < doc.lines && hidden[j + 1]) j++;
    out.push({ from: doc.line(i + 1).from, to: doc.line(j + 1).to }); i = j;
  }
  return out;
}
export const setHidden = StateEffect.define<{ hidden: boolean[]; pad: number; /** The branch's last line; without it, the page's. */ last?: number }>();
export const hiddenField = StateField.define<Hidden>({
  create: (s) => build(s.doc, [], 0, s.doc.length),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setHidden)) return build(tr.newDoc, hiddenRanges(tr.newDoc, e.value.hidden), e.value.pad, tr.newDoc.line(Math.max(1, Math.min(tr.newDoc.lines, (e.value.last ?? tr.newDoc.lines - 1) + 1))).to);
    if (!tr.docChanged) return v;
    const end = tr.changes.mapPos(v.end, 1); if (!v.ranges.length) return { ...v, end };
    const doc = tr.newDoc, ranges: Range[] = [];
    // What's hidden in the branch and what's hidden after it are two things: a line written between them shows.
    for (const r of v.ranges.flatMap((r) => (r.from <= v.end && v.end < r.to ? [{ from: r.from, to: v.end }, { from: v.end + 1, to: r.to }] : [r]))) {
      if (tr.changes.touchesRange(r.from, r.to) === "cover" && r.to > r.from) continue;
      const a = doc.lineAt(tr.changes.mapPos(r.from, 1)).from, b = doc.lineAt(Math.max(a, tr.changes.mapPos(r.to, -1))).to, last = ranges[ranges.length - 1];
      if (last && a <= last.to + 1) last.to = Math.max(last.to, b); else ranges.push({ from: a, to: b });
    }
    return build(doc, ranges, v.pad, end);
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((view) => view.state.field(f).atomic)],
});

export const hiddenAt = (h: Hidden, pos: number) => h.ranges.find((r) => pos >= r.from && pos <= r.to);
/** The first and last positions that show. `from > to` when nothing does. */
export function shownSpan(state: EditorState): Range {
  const h = state.field(hiddenField).ranges, a = h[0], b = h[h.length - 1];
  return { from: a && a.from === 0 ? a.to + 1 : 0, to: b && b.to === state.doc.length ? b.from - 1 : state.doc.length };
}
/** The line shown before or after the one at `pos`, or null. */
export function neighbour(state: EditorState, pos: number, dir: -1 | 1) {
  const h = state.field(hiddenField), l = state.doc.lineAt(pos);
  let p = dir < 0 ? l.from - 1 : l.to + 1;
  if (p < 0 || p > state.doc.length) return null;
  const r = hiddenAt(h, p); if (r) p = dir < 0 ? r.from - 1 : r.to + 1;
  return p < 0 || p > state.doc.length ? null : state.doc.lineAt(p);
}
const marks = new WeakMap<Text, number[]>();
/** The length of a subline's mark, or 0: how the editor knows one without parsing the page. */
export function subMark(state: EditorState, l: { number: number }): number {
  let m = marks.get(state.doc); if (!m) marks.set(state.doc, (m = subMarks(state.doc.toString()))); return m[l.number - 1] ?? 0;
}
/** Where a line's own text starts: after its indentation, and a subline's mark. */
export const textStart = (state: EditorState, l: { from: number; number: number; text: string }) => l.from + leadOf(l.text).length + subMark(state, l);

/** Where a line's words end: before its dates (dates.ts). The caret doesn't go past it. */
type At = { from: number; to: number; number: number; text: string };
export const dateEnds = Facet.define<(s: EditorState, l: At) => number, (s: EditorState, l: At) => number>({ combine: (v) => v[0] ?? ((_s, l) => l.to) });
export const textEnd = (state: EditorState, l: At) => Math.max(textStart(state, l), state.facet(dateEnds)(state, l));

const passes = (tr: Transaction) => tr.annotation(external) || tr.annotation(structural) || tr.isUserEvent("undo") || tr.isUserEvent("redo");

/** Keeps edits off hidden lines, and a zoomed branch's lines inside the branch. */
const guardEdits = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || passes(tr)) return tr;
  const state = tr.startState, doc = state.doc, h = state.field(hiddenField), span = shownSpan(state);
  if (!h.ranges.length && !h.pad) return tr;
  if (span.from > span.to) return [];
  let touched = false, caret = -1;
  const changes: { from: number; to: number; insert: string }[] = [];
  tr.changes.iterChanges((from, to, _f, _t, ins) => {
    let a = Math.max(span.from, Math.min(span.to, from)), b = Math.max(a, Math.min(span.to, to)), insert = ins.toString();
    const ra = hiddenAt(h, a), rb = hiddenAt(h, b);
    if (ra) a = Math.min(span.to, ra.to + 1);
    if (rb) b = Math.max(a, rb.from - 1);
    const inside = h.ranges.filter((r) => r.from > a && r.to < b);
    if (inside.length) {
      // The lines on either side join; what was hidden between them follows, under the line they became. It's worked
      // around, never replaced, so it stays hidden.
      const end = doc.lineAt(b).to, first = inside[0]!, last = inside[inside.length - 1]!;
      caret = a + insert.length; touched = true;
      changes.push({ from: a, to: first.from - 1, insert: insert + doc.sliceString(b, end) });
      inside.forEach((r, i) => { const next = inside[i + 1]; if (next && next.from - 1 > r.to) changes.push({ from: r.to, to: next.from - 1, insert: "" }); });
      if (end > last.to) changes.push({ from: last.to, to: end, insert: "" });
      return;
    } else if (a === b && insert[0] === "\n") {
      // A new line after a folded one goes after what's folded under it, but never out of the zoomed branch.
      const r = h.ranges.find((x) => x.from === a + 1), to = r ? Math.min(r.to, h.end) : a;
      if (to > a) { a = b = to; caret = a + insert.length; touched = true; }
    }
    if (a !== from || b !== to) touched = true;
    changes.push({ from: a, to: b, insert });
  });
  const spec: TransactionSpec = touched ? {
    changes, effects: tr.effects, scrollIntoView: tr.scrollIntoView, selection: caret >= 0 ? EditorSelection.cursor(caret) : undefined,
    annotations: tr.annotation(Transaction.userEvent) ? Transaction.userEvent.of(tr.annotation(Transaction.userEvent)!) : undefined,
  } : tr;
  if (!h.pad) return spec;
  const set = touched ? state.changes(changes) : tr.changes, after = touched ? set.apply(doc) : tr.newDoc, pads: { from: number; insert: string }[] = [];
  set.iterChangedRanges((_a, _b, from, to) => {
    for (let p = from; p <= to;) {
      const l = after.lineAt(p), miss = h.pad - columns(leadOf(l.text));
      if (miss > 0 && l.text.trim() && !pads.some((x) => x.from === l.from)) pads.push({ from: l.from, insert: " ".repeat(miss) });
      p = l.to + 1;
    }
  });
  return pads.length ? [spec, { changes: pads, sequential: true }] : spec;
});

/** A caret never sits in hidden lines, in a line's indentation or in its dates: it goes to where the text starts or ends.
 *  A selection takes in all of a line's dates or none. */
const guardCaret = (touch: () => boolean) => EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged) return tr;
  const state = tr.startState, h = state.field(hiddenField), span = shownSpan(state); if (span.from > span.to) return tr;
  const was = state.selection.main, now = tr.selection.main;
  const place = (p: number, old: number) => {
    let q = Math.max(span.from, Math.min(span.to, p));
    const r = hiddenAt(h, q); if (r) q = p < old ? r.from - 1 : Math.min(span.to, r.to + 1);
    const l = state.doc.lineAt(q), t = textStart(state, l), e = textEnd(state, l);
    if (q > e) return now.empty || (p !== now.to ? q < l.to : p < old) ? e : l.to;
    if (q >= t) return q;
    // Going left from where the text starts leaves the line; anything else lands on the text.
    if (p < old && old <= t && old >= l.from) { const up = neighbour(state, l.from, -1); return up ? textEnd(state, up) : t; }
    return t;
  };
  // Native selection handles belong to the phone: moving an end under someone's finger would drop it.
  if (!now.empty && touch()) return tr;
  const head = place(now.head, was.head), anchor = now.empty ? head : place(now.anchor, now.anchor === was.anchor ? now.anchor : was.anchor);
  if (head === now.head && anchor === now.anchor) return tr;
  return [tr, { selection: now.empty ? EditorSelection.cursor(head, undefined, undefined, now.goalColumn) : EditorSelection.range(anchor, head), sequential: true }];
});
export const hiding = (touch: () => boolean) => [hiddenField, guardEdits, guardCaret(touch)];
