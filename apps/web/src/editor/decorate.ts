// How a line of the page is drawn: its colours, its indentation, and Markdown marks that hide until the caret is in them.
// Every character stays in the document; nothing here changes the text.
import { chipOf, itemOf, type Kind, type Line, type Token } from "@dynadoro/core";
import type { Range as RangeOf } from "@codemirror/state";
import { Prec, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Controller } from "./controller";
import { ChipWidget, isDate } from "./dates";
import { hiddenAt, hiddenField } from "./hidden";
import { columns, defaultUnit, leadOf } from "./text";

/** Something outside the text changed (the run, a setting, the focus): draw the lines again. */
export const redraw = StateEffect.define<null>();
/** One line lifted or slid by a finger or the pointer. */
export const setMoving = StateEffect.define<{ lines: [number, number] | null; cls: string }>();

const gone = Decoration.replace({});
const isMark = (cls: string) => /(?:^| )(?:hl-mk|md-mk)(?: |$)/.test(cls), opens = (cls: string) => /(?:^| )(?:md-tok|hl-wiki|hl-mdl)(?: |$)/.test(cls);
const typing = Decoration.mark({ class: "hl-bang" });
const lead = Decoration.mark({ class: "lg-lead" }), whole = Decoration.mark({ class: "lg-len" });

/** The colours of one line. `caret`: where the caret is in it, or -1. */
function lineMarks(at: number, raw: string, tokens: Token[], kind: Kind, line: Line | undefined, caret: number, fenceOpen: boolean, ink: (tag: string) => string | null, chip: (raw: string) => ChipWidget, bang: { from: number; to: number } | null, out: RangeOf<Decoration>[]) {
  if (bang) out.push(typing.range(bang.from, bang.to));
  for (const t of tokens) {
    if (t.to <= t.from || t.cls === "hl-dt") continue;
    // A date is a chip, except while it's being typed.
    if (isDate(t)) { if (!bang || at + t.from >= bang.to || at + t.to <= bang.from) out.push(Decoration.replace({ widget: chip(raw.slice(t.from, t.to)) }).range(at + t.from, at + t.to)); continue; }
    let cls = t.cls; const attributes: Record<string, string> = {};
    if (isMark(cls)) {
      if (line?.type === "sub" && !raw.slice(0, t.from).trim()) { out.push(gone.range(at + t.from, at + t.to)); continue; } // a subline's is never drawn
      let host: Token | null = null;
      for (const p of tokens) if (p !== t && opens(p.cls) && p.from <= t.from && p.to >= t.to && (!host || p.to - p.from <= host.to - host.from)) host = p;
      if (!host || caret < host.from || caret > host.to) { out.push(gone.range(at + t.from, at + t.to)); continue; }
    } else if (/md-fence/.test(cls)) { if (fenceOpen) cls += " open"; else if (/beside/.test(cls)) { out.push(gone.range(at + t.from, at + t.to)); continue; } }
    else if (/md-hr/.test(cls) && caret >= t.from && caret <= t.to) cls += " open";
    else if (/hl-num/.test(cls)) {
      // The page's own unit after a bare number: drawn, never in the text.
      if (/^\d+(?:\.\d+)?\s*$/.test(raw.slice(t.from, t.to))) attributes["data-u"] = defaultUnit(kind, !!line?.isBreak);
    } else if (t.tag) { const c = ink(t.tag); if (c) attributes.style = `--tag:${c}`; }
    else if (t.mention) { attributes["data-m"] = t.mention; }
    if (opens(cls) && !(caret >= t.from && caret <= t.to)) cls += " shut";
    out.push(Decoration.mark({ class: cls, attributes }).range(at + t.from, at + t.to));
  }
}

export function lineColours(ctrl: Controller) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet; /** "- 45 m" wraps as one. */ lengths = Decoration.none;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) {
      if (u.docChanged && ctrl.heldHead >= 0) ctrl.heldHead = u.changes.mapPos(ctrl.heldHead);
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || u.transactions.some((t) => t.effects.length)) this.decorations = this.build(u.view);
      ctrl.measure();
    }
    build(view: EditorView): DecorationSet {
      const { state } = view, { doc, lines, rows } = ctrl.page(state), h = state.field(hiddenField), moving = state.field(movingField), out: RangeOf<Decoration>[] = [], lens: RangeOf<Decoration>[] = [];
      const head = view.hasFocus && !ctrl.holdMarks ? state.selection.main.head : ctrl.holdMarks ? ctrl.heldHead : -1, headLine = head >= 0 ? state.doc.lineAt(head).number - 1 : -1;
      const hl = lines[headLine], block = hl?.type === "code" ? (hl.at as number) : -1;
      const { marks } = ctrl.page(state), { dim, hits } = ctrl.marks(state);
      for (const { from, to } of view.visibleRanges) for (let pos = from; pos <= to;) {
        const l = state.doc.lineAt(pos), n = l.number - 1, r = hiddenAt(h, l.from); pos = l.to + 1;
        if (r) { pos = r.to + 1; continue; }
        const line = lines[n], row = rows[n], ind = leadOf(l.text), cols = columns(ind), code = line?.type === "code";
        let cls = marks[n] ?? "";
        if (dim?.[n]) cls += " ln-quiet";
        if (hits?.size && !hits.has(n) && line?.type !== "blank") cls += " ln-ctx";
        if (row && row.parts.length) cls += ctrl.below(n, row) ? " ln-under" : ctrl.wide(row) ? " ln-ans ln-wide" : " ln-ans";
        if (line?.kids && !code && line.type !== "blank") cls += " ln-kids";
        if (code) cls += ` ln-code ln-code-${line.fence as string}`;
        // A subline sits under its item's own words, not a level in.
        const own = line?.type === "sub" ? itemOf(lines, n) : -1, x = own < 0 ? cols - h.pad : own === ctrl.root ? 0 : lines[own].ind - h.pad;
        if (own >= 0) cls += " ln-sub";
        if (moving.lines && n >= moving.lines[0] && n <= moving.lines[1]) cls += ` ${moving.cls}`;
        out.push(Decoration.line({ class: cls.trim() || undefined, attributes: { style: `--n:${Math.max(0, x)};--c:${cols}` } }).range(l.from));
        if (ind) out.push(lead.range(l.from, l.from + ind.length));
        const tokens = ctrl.core.tokens(l.text, doc.kind, line), num = tokens.find((t) => /hl-num/.test(t.cls)), sep = tokens.find((t) => t.cls === "hl-sep");
        if (num && num.to > num.from) lens.push(whole.range(l.from + (sep && num.from - sep.to < 4 ? sep.from : num.from), l.from + num.to));
        lineMarks(l.from, l.text, tokens, doc.kind, line, headLine === n ? head - l.from : -1, code && line.at === block, ctrl.ink, (d) => new ChipWidget(chipOf(ctrl.core.dates, doc.id, n, d)), ctrl.bang?.line === n ? ctrl.bang : null, out);
        const hit = hits?.get(n);
        if (hit) for (const [a, b] of hit) if (b > a) out.push(Decoration.mark({ class: ctrl.props.search?.current === n ? "lg-hit cur" : "lg-hit" }).range(l.from + a, l.from + Math.min(b, l.length)));
      }
      this.lengths = Decoration.set(lens); return Decoration.set(out, true);
    }
  // Lowest goes outermost: around the colours, so none of them splits it.
  }, { decorations: (v) => v.decorations, provide: (p) => Prec.lowest(EditorView.decorations.of((v) => v.plugin(p)?.lengths ?? Decoration.none)) });
}

export const movingField = StateField.define<{ lines: [number, number] | null; cls: string }>({
  create: () => ({ lines: null, cls: "" }),
  update(v, tr) { for (const e of tr.effects) if (e.is(setMoving)) return e.value; return tr.docChanged && v.lines ? { lines: null, cls: "" } : v; },
});

// ─── Room under a line: a long answer, or what the line can do (docs/WEBAPP.md "Phone") ───
export interface Slot { line: number; kind: "answer" | "tray" }
class SlotWidget extends WidgetType {
  constructor(readonly id: string, readonly ctrl: Controller) { super(); }
  eq(o: SlotWidget) { return o.id === this.id; }
  toDOM() { const el = document.createElement("div"); el.className = "lg-slot"; this.ctrl.slotIn(this.id, el); return el; }
  destroy(el: HTMLElement) { this.ctrl.slotOut(this.id, el); }
  get estimatedHeight() { return this.id.startsWith("tray") ? 52 : 26; }
  ignoreEvent() { return true; }
}
export const setSlots = StateEffect.define<Slot[]>();
export const slotId = (s: Slot) => `${s.kind}:${s.line}`;
export const slotField = (ctrl: Controller) => StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setSlots)) {
      return Decoration.set(e.value.filter((s) => s.line < tr.newDoc.lines).map((s) => Decoration.widget({ widget: new SlotWidget(slotId(s), ctrl), block: true, side: 1 }).range(tr.newDoc.line(s.line + 1).to)));
    }
    return tr.docChanged ? v.map(tr.changes) : v;
  },
  provide: (f) => EditorView.decorations.from(f),
});
/**
 * CodeMirror (6.44.5) reads what was typed back from the page, and when a line has a slot under it, it misses the line
 * break after the slot: a letter typed at the end of the line would join the next line onto it. The break is put back.
 */
export const keepBreak = (field: StateField<DecorationSet>) => EditorView.inputHandler.of((view, from, to, text, insert) => {
  const { state } = view, end = to - 1;
  // Only a break nobody asked to lose: past the selection, and not a plain delete of the break itself.
  if (end < from || state.sliceDoc(end, to) !== "\n" || state.selection.main.to > end || text.endsWith("\n") || (!text && from === end)) return false;
  let slot = false; state.field(field).between(end, end, () => { slot = true; return false; }); if (!slot) return false;
  const tr = insert(), most = from + text.length, { anchor, head } = tr.newSelection.main;
  view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor: Math.min(anchor, most), head: Math.min(head, most) }, scrollIntoView: true, userEvent: tr.annotation(Transaction.userEvent) ?? "input.type" });
  return true;
});
