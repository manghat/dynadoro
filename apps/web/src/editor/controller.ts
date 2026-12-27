// Holds one page's CodeMirror view and keeps it and the core saying the same thing. The view's document is the page's
// text; everything drawn beside it (answers, bullets, bands) is read from `shot`, which is rebuilt after each layout.
import { history, historyKeymap, isolateHistory, standardKeymap } from "@codemirror/commands";
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state";
import { BlockType, EditorView, keymap, placeholder } from "@codemirror/view";
import type { ActionPart, Command, CommandResult, Core, Doc, Line, Row } from "@dynadoro/core";
import { Merge } from "@dynadoro/sync";
import { clipboard, keys } from "./commands";
import { drawnCaret } from "./caret";
import { lineColours, movingField, redraw, setSlots, slotField, slotId, type Slot } from "./decorate";
import { external, hiddenAt, hiddenField, hiding, setHidden, structural, shownSpan } from "./hidden";
import { columns, diffText, leadOf } from "./text";

export type Open = { docId: string; line: number | null } | { url: string } | { create: string };
export interface Props {
  search?: string; tag?: string | null; /** the page line of the current search match */ hit?: number | null;
  insets?: { top?: number; bottom?: number };
  onOpen?(to: Open): void; onTag?(tag: string | null): void; onNote?(text: string): void; onKeyboard?(up: boolean): void; onCaret?(line: number): void;
}
export type Suggestion = NonNullable<ReturnType<Core["suggest"]>>["items"][number];
export interface Page { doc: Doc; lines: Line[]; rows: (Row | undefined)[] }
export interface Spot { line: number; top: number; height: number; x: number }
/** What the layers around the text are drawn from. */
export interface Shot {
  page: Page; spots: Spot[]; width: number; col: number; phone: boolean; touch: boolean; outlined: boolean; pad: number; root: number | null;
  hidden(line: number): boolean; bottomOf(line: number): number; caret: number; focused: boolean; empty: boolean; doneHidden: number; blank: boolean;
  slots: Map<string, HTMLElement>; tray: number; flash: Map<number, number>;
}
const coarse = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null;
export const isTouch = () => !!coarse?.matches;
export const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const PHONE = 560, STAY = 2000;

const LINES: Record<string, [string, string]> = {
  plan: ["Standup - 15m\nWrite proposal - 2p\n  pomodoros, with a break between. Notes go on any line\nlunch - 45m\nInbox zero - 20m\n\n? finish", "What's the smallest next step? Give it a number.\n  e.g. Outline the first section - 20m"],
  project: ["Research - 3p\n  competitors, pricing pages, reviews\nFirst draft - 4p\nReply to Sam - 15m\n\n? left", "What's the smallest next step? Give it a number.\n  e.g. Outline the first section - 1p"],
};
export const emptyBranch = (kind: string) => LINES[kind][1];

export class Controller {
  view!: EditorView; docId = ""; shot: Shot | null = null; props: Props = {}; hoverLine = -1;
  /** While the mouse is down, marks keep still so the text doesn't shift under a selection. */
  holdMarks = false; heldHead = -1;
  /** What `#` or `[[` could finish as, and which one is picked. */
  suggest: { from: number; to: number; items: Suggestion[]; i: number } | null = null;
  private base = ""; private quietly = 0; private sig = ""; private off: () => void; private subs = new Set<() => void>();
  private slotEls = new Map<string, HTMLElement>(); private slots: Slot[] = []; private tray = -1; private flashes = new Map<number, number>();
  private states = new Map<string, EditorState>(); private memo: { doc: unknown; version: number; stamp: number; page: Page } | null = null;
  private settleT = 0; private typedAt = 0; private root: number | null = null; private attrs = new Compartment(); private armed: string | null = null; private armT = 0;
  private marksMemo: { page: Page; key: string; v: ReturnType<Controller["marks"]> } | null = null; private phone = false; private raf = 0; private ticker = 0; private minute = 0;

  constructor(readonly core: Core, readonly host: HTMLElement, docId: string) {
    this.docId = docId; this.base = this.doc.text;
    this.phone = host.clientWidth > 0 && host.clientWidth < PHONE;
    this.view = new EditorView({ parent: host, state: this.freshState(), dispatchTransactions: (trs, view) => this.take(trs, view) });
    this.sig = this.viewSig(); this.project(false);
    this.off = core.subscribe((why) => this.fromCore(why));
    coarse?.addEventListener("change", this.onPointerKind);
    this.ticker = window.setInterval(() => this.tick(), 250);
  }
  destroy() { this.off(); clearInterval(this.ticker); clearTimeout(this.settleT); clearTimeout(this.armT); cancelAnimationFrame(this.raf); coarse?.removeEventListener("change", this.onPointerKind); this.view.destroy(); }
  private onPointerKind = () => { this.view.dispatch({ effects: this.attrs.reconfigure(this.content()) }); this.refresh(); };

  // ─── For React: the layers re-render when the snapshot changes ───
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getShot = () => this.shot;
  private n = 0; getTick = () => this.n;
  tell() { this.n++; for (const f of this.subs) f(); }

  get doc(): Doc { const d = this.core.doc(this.docId); if (!d) throw new Error(`no page ${this.docId}`); return d; }
  get text() { return this.view.state.doc.toString(); }

  private content() {
    // A phone's keyboard keeps its autocorrect and capitals; on a desk the page is left as it's typed.
    const on = isTouch();
    return EditorView.contentAttributes.of({ "aria-label": "Page", spellcheck: String(on), autocorrect: on ? "on" : "off", autocapitalize: on ? "sentences" : "off", translate: "no" });
  }
  private freshState() {
    const d = this.doc;
    return EditorState.create({
      doc: d.text, selection: { anchor: 0 },
      extensions: [
        hiding(isTouch), slotField(this), movingField, lineColours(this), drawnCaret(this), history({ newGroupDelay: 1500 }), this.attrs.of(this.content()),
        Prec.high(keymap.of(keys(this))), keymap.of([...historyKeymap, ...standardKeymap]), EditorView.lineWrapping, clipboard(this), placeholder(() => this.hint()),
        EditorView.scrollMargins.of(() => ({ top: (this.props.insets?.top ?? 0) + 12, bottom: (this.props.insets?.bottom ?? 0) + 24 })),
        EditorView.domEventHandlers({
          blur: () => { this.suggest = null; setTimeout(() => { if (!this.gone && !this.view.hasFocus) this.project(false); }, 0); },
          compositionend: () => { setTimeout(() => this.catchUp(), 0); },
        }),
        EditorState.tabSize.of(2),
      ],
    });
  }
  private get gone() { return !this.view.dom.isConnected; }
  private hint() { const el = document.createElement("span"); el.className = "lg-ph"; el.textContent = LINES[this.doc.kind][0]; return el; }

  /** Another page in the same place. Its caret and undo history are kept for when you come back. */
  show(docId: string) {
    if (docId === this.docId) return;
    this.states.delete(this.docId); this.states.set(this.docId, this.view.state);
    if (this.states.size > 12) this.states.delete(this.states.keys().next().value!);
    this.docId = docId; this.tray = -1; this.flashes.clear(); this.slots = []; this.memo = null;
    const kept = this.states.get(docId);
    this.view.setState(kept ?? this.freshState()); this.base = this.text;
    if (kept && this.text !== this.doc.text) this.applyCore("sync");
    this.sig = this.viewSig(); this.project(false);
  }
  set(props: Props) {
    const was = this.props; this.props = props;
    if (was.search !== props.search || was.tag !== props.tag) this.sync(); else if (was.hit !== props.hit) this.refresh();
  }

  // ─── The two copies of the text ───
  private take(trs: readonly Transaction[], view: EditorView) {
    const mine = trs.some((t) => t.docChanged && !t.annotation(external));
    if (mine) { this.typedAt = Date.now(); this.push(trs[trs.length - 1].state.doc.toString()); }
    view.update(trs);
    if (mine) {
      this.sig = this.viewSig();
      if (trs.some((t) => t.isUserEvent("undo") || t.isUserEvent("redo"))) this.project(true);
      this.catchUp();
    }
    if (trs.some((t) => t.selection || t.docChanged)) this.props.onCaret?.(this.caretLine());
    this.offer(trs);
    this.placeSlots();
  }
  // Suggestions come up as you type; moving the caret puts them away.
  private offer(trs: readonly Transaction[]) {
    const typed = trs.some((t) => t.docChanged && (t.isUserEvent("input.type") || t.isUserEvent("delete"))), moved = trs.some((t) => t.selection || t.docChanged); if (!moved) return;
    const s = this.view.state.selection.main, l = this.view.state.doc.lineAt(s.head), was = this.suggest;
    const got = typed && s.empty && (isTouch() || !this.view.composing) ? this.core.suggest(l.text, s.head - l.from, this.docId) : null;
    this.suggest = got?.items.length ? { from: l.from + got.from, to: l.from + got.to, items: got.items, i: was?.from === l.from + got.from ? Math.min(was.i, got.items.length - 1) : 0 } : null;
  }
  suggestKey(key: "up" | "down" | "pick" | "close"): boolean {
    const s = this.suggest; if (!s) return false;
    if (key === "up" || key === "down") { this.suggest = { ...s, i: (s.i + (key === "down" ? 1 : -1) + s.items.length) % s.items.length }; this.tell(); }
    else if (key === "pick") this.pick(s.i); else { this.suggest = null; this.tell(); }
    return true;
  }
  pick(i: number) {
    const s = this.suggest, x = s?.items[i]; if (!s || !x) return; this.suggest = null;
    this.view.dispatch({ changes: { from: s.from, to: s.to, insert: x.insert }, selection: { anchor: s.from + x.insert.length }, userEvent: "input.complete", scrollIntoView: true }); this.view.focus(); this.tell();
  }
  /** What was typed goes to the core. If the page changed underneath in the meantime, the two are merged, never overwritten. */
  private push(text: string) {
    const d = this.doc, out = d.text === this.base ? text : Merge.mergeText(this.base, text, d.text);
    this.quietly++;
    try { this.core.dispatch({ do: "text", docId: this.docId, text: out }); } finally { this.quietly--; }
    this.base = text;
  }
  private fromCore(why: "local" | "sync" | "tick") {
    if (this.quietly || !this.core.doc(this.docId)) return;
    if (this.doc.text !== this.text) { this.waiting = why === "sync" ? "sync" : "local"; this.catchUp(); } else this.sync();
  }
  private waiting: "local" | "sync" = "sync";
  /** Takes in what the core has and the page doesn't. Never while someone is composing: it waits for the word to end. */
  private catchUp() {
    if (this.gone || this.view.composing || !this.core.doc(this.docId) || this.doc.text === this.text) return;
    this.applyCore(this.waiting); this.waiting = "sync";
  }
  private applyCore(why: "local" | "sync", caret?: { anchor: number; head: number }) {
    const from = this.text, to = this.doc.text, { state } = this.view;
    if (from !== to) {
      const changes = state.changes(diffText(from, to)), next = changes.apply(state.doc);
      const follow = (pos: number) => {
        const l = state.doc.lineAt(pos), n = Math.max(0, Math.min(next.lines - 1, Merge.followLine(from, to, l.number - 1))), nl = next.line(n + 1), mapped = changes.mapPos(pos, 1);
        if (nl.text !== l.text && mapped >= nl.from && mapped <= nl.to) return mapped;
        return nl.from + Math.min(nl.length, pos - l.from);
      };
      const s = state.selection.main, sel = caret ?? { anchor: follow(s.anchor), head: follow(s.head) };
      const at = (p: number) => Math.max(0, Math.min(next.length, p));
      this.view.dispatch({
        changes, selection: { anchor: at(sel.anchor), head: at(sel.head) }, scrollIntoView: !!caret && this.view.hasFocus,
        annotations: [external.of(true), Transaction.addToHistory.of(why === "local"), isolateHistory.of("full"), Transaction.userEvent.of("core")],
      });
    } else if (caret) this.view.dispatch({ selection: caret });
    this.base = to; this.sync(true);
  }
  /** Runs a command and puts the caret where it belongs afterwards: `line` keeps the same place in the same words. */
  run(cmd: Command, place?: (r: CommandResult) => { line: number; fromEnd: number; span?: number } | null): CommandResult {
    this.quietly++;
    let r: CommandResult;
    try { r = this.core.dispatch(cmd); } finally { this.quietly--; }
    if (r.note) this.props.onNote?.(r.note);
    if (!this.core.doc(this.docId)) return r;
    const at = r.ok ? place?.(r) : null, text = this.doc.text;
    let caret: { anchor: number; head: number } | undefined;
    if (at) {
      const L = text.split("\n"), end = (n: number) => { let p = 0; for (let i = 0; i <= n && i < L.length; i++) p += L[i].length + 1; return p - 1; };
      const n = Math.min(at.line, L.length - 1), e = end(n), p = Math.max(e - L[n].length + leadOf(L[n]).length, e - at.fromEnd); caret = { anchor: p, head: p };
    }
    if (text !== this.text || caret) this.applyCore("local", caret); else this.sync();
    return r;
  }
  /** A button in the answers. A command that needs a second press (switching a running timer) arms the button first. */
  act(part: ActionPart): "armed" | "done" {
    const r = this.run(part.cmd, (x) => (part.cmd.do === "split" && x.line != null ? { line: x.line, fromEnd: 0 } : null));
    if (part.cmd.do === "split" && r.ok) this.view.focus();
    clearTimeout(this.armT); this.armed = r.confirm ? JSON.stringify(part.cmd) : null;
    if (this.armed) this.armT = window.setTimeout(() => { this.armed = null; this.tell(); }, 4000);
    return r.confirm ? "armed" : "done";
  }

  // ─── What shows ───
  private viewSig() { const d = this.doc; return [d.zoom ?? "", JSON.stringify(d.folded), this.core.state.settings.hideDone, this.props.search ?? "", this.props.tag ?? ""].join("\u0000"); }
  /** The core may have changed anything: look at folds, zoom, search and answers again. */
  sync(keep = false) {
    const s = this.viewSig(), moved = s !== this.sig; this.sig = s;
    if (moved) this.project(false); else if (keep || (this.core.state.settings.hideDone && !this.settleT)) this.project(true); else this.refresh();
  }
  /** Works out which lines show. `keep`: the caret's own line never goes, and a line that was just done stays for a moment. */
  project(keep: boolean) {
    const { state } = this.view, d = this.doc; if (d.text !== this.text) return this.refresh();
    const v = this.core.view(d, { search: this.props.search || undefined, tag: this.props.tag || undefined }), hidden = v.hidden.slice(0, state.doc.lines);
    for (let i = hidden.length; i < state.doc.lines; i++) hidden.push(i < v.from || i > v.to);
    const zoomed = v.root != null && v.root >= 0, L = this.core.lines(d);
    let pad = 0;
    if (zoomed) { let min = Infinity; for (let i = v.from; i <= v.to; i++) if (L[i] && L[i].ind >= 0) min = Math.min(min, L[i].ind); pad = min === Infinity ? L[v.root!].ind + 2 : min; }
    const caretLine = state.doc.lineAt(state.selection.main.head).number - 1, was = state.field(hiddenField), shown = (n: number) => !hiddenAt(was, state.doc.line(n + 1).from);
    // The blank line you're about to write on isn't in the branch yet, but it's where you are.
    if (this.view.hasFocus && zoomed && caretLine > v.to && !state.doc.line(caretLine + 1).text.trim()) {
      let all = true; for (let i = v.to + 1; i <= caretLine; i++) if (state.doc.line(i + 1).text.trim()) all = false;
      if (all && columns(state.doc.line(caretLine + 1).text) >= pad) for (let i = v.to + 1; i <= caretLine; i++) hidden[i] = false;
    }
    let wait = 0;
    if (keep) {
      if (this.view.hasFocus && hidden[caretLine] && shown(caretLine)) hidden[caretLine] = false;
      if (this.core.state.settings.hideDone) for (let i = 0; i < hidden.length; i++) if (hidden[i] && shown(i) && i >= v.from && i <= v.to) { hidden[i] = false; wait = STAY; }
    }
    clearTimeout(this.settleT); this.settleT = 0;
    if (wait) this.settleT = window.setTimeout(this.settle, wait);
    this.root = zoomed ? v.root : null;
    const effect = setHidden.of({ hidden, pad });
    this.view.dispatch({ effects: effect });
    // A caret left on a line that no longer shows goes to the one it's now under.
    const head = this.view.state.selection.main.head, r = hiddenAt(this.view.state.field(hiddenField), head), span = shownSpan(this.view.state);
    if (r && span.from <= span.to) this.view.dispatch({ selection: EditorSelection.cursor(Math.max(span.from, r.from - 1)) });
  }
  // Not mid-word: while you're typing, the line waits until you pause.
  private settle = () => {
    this.settleT = 0;
    if (this.gone) return;
    if (this.view.composing || (this.view.hasFocus && Date.now() - this.typedAt < 1200)) { this.settleT = window.setTimeout(this.settle, 600); return; }
    this.project(false);
  };
  refresh() { this.view.dispatch({ effects: redraw.of(null) }); }

  page(state: EditorState): Page {
    const stamp = Math.floor(Date.now() / 60000), m = this.memo;
    if (m && m.doc === state.doc && m.version === this.core.version && m.stamp === stamp) return m.page;
    const text = state.doc.toString(), d = this.doc, doc = d.text === text ? d : { ...d, text };
    const page = { doc, lines: this.core.lines(doc), rows: this.core.rows(doc) };
    this.memo = { doc: state.doc, version: this.core.version, stamp, page };
    return page;
  }
  /** Focus mode's lit lines, the lines that are only there for context, and search matches. */
  marks(state: EditorState): { lit: Set<number> | null; ctx: Set<number> | null; hits: Map<number, [number, number][]> | null } {
    const page = this.page(state), { search, tag } = this.props, run = this.core.run(), focus = !!this.core.state.settings.focusMode && !!run && run.docId === this.docId && run.phase !== "done" && run.line >= 0;
    const key = `${search}|${tag}|${focus ? run!.line : ""}`; if (this.marksMemo?.page === page && this.marksMemo.key === key) return this.marksMemo.v;
    const L = page.lines; let lit: Set<number> | null = null, ctx: Set<number> | null = null, hits: Map<number, [number, number][]> | null = null;
    if (focus && L[run!.line]) { lit = new Set(); for (let a = run!.line; a >= 0; a = L[a].parent) lit.add(a); for (let i = run!.line; i <= L[run!.line].end; i++) lit.add(i); }
    if (search?.trim()) { hits = new Map(); for (const h of this.core.find(search, this.docId)) if (h.docId === this.docId) hits.set(h.line, h.ranges); }
    const found = hits?.size ? new Set(hits.keys()) : tag ? new Set(L.filter((l) => l.tags?.some((t) => t === tag || t.startsWith(tag + "/"))).map((l) => l.line)) : null;
    if (found?.size) { ctx = new Set(); for (const f of found) for (let a = L[f]?.parent ?? -1; a >= 0; a = L[a].parent) if (!found.has(a)) ctx.add(a); }
    const v = { lit, ctx, hits }; this.marksMemo = { page, key, v }; return v;
  }
  /** A tag's own colour, from Settings → Tags; a nested tag takes its parent's. */
  ink = (tag: string) => { const t = tag.toLowerCase(), s = this.core.state.settings.tags?.find((x) => t === x.name || t.startsWith(x.name + "/")); return s && s.color !== "violet" ? `var(--tc-${s.color})` : null; };

  // ─── Room under lines ───
  /** Does this line's answer go under it? A long one does on a phone, so it never squeezes the words. */
  below(_line: number, row: Row) { return this.phone && row.parts.length === 1 && row.parts[0].k === "text" && row.parts[0].text.length > 12; }
  private placeSlots() {
    const { rows } = this.page(this.view.state), h = this.view.state.field(hiddenField), doc = this.view.state.doc, out: Slot[] = [];
    if (this.phone) rows.forEach((row, line) => {
      if (!row || line >= doc.lines || hiddenAt(h, doc.line(line + 1).from)) return;
      if (this.below(line, row)) out.push({ line, kind: "answer" });
      else if (line === this.tray || row.parts.some((p) => p.k === "controls" || (p.k === "ask" && p.open))) out.push({ line, kind: "tray" });
    });
    if (out.length === this.slots.length && out.every((s, i) => s.line === this.slots[i].line && s.kind === this.slots[i].kind)) return;
    this.slots = out; this.view.dispatch({ effects: setSlots.of(out) });
  }
  slotIn(id: string, el: HTMLElement) { this.slotEls.set(id, el); }
  slotOut(id: string, el: HTMLElement) { if (this.slotEls.get(id) === el) this.slotEls.delete(id); }
  /** Opens what a line can do, under it (a tap on its answer). */
  toggleTray(line: number) { this.tray = this.tray === line ? -1 : line; this.placeSlots(); this.refresh(); }

  // ─── Geometry ───
  measure() { this.view?.requestMeasure(this.measuring); }
  resized() { const phone = this.host.clientWidth > 0 && this.host.clientWidth < PHONE; if (phone !== this.phone) { this.phone = phone; this.tray = -1; this.placeSlots(); this.refresh(); } else this.view.requestMeasure(this.measuring); }
  private measuring = {
    key: this,
    read: (view: EditorView): Shot => {
      const { state } = view, page = this.page(state), h = state.field(hiddenField), L = page.lines, doc = state.doc, span = shownSpan(state), zoomedOut = this.root == null;
      const fs = parseFloat(getComputedStyle(view.contentDOM).fontSize) || 17, col = fs * 0.8;
      const box = (n: number) => { const b = view.lineBlockAt(doc.line(n + 1).from), t = Array.isArray(b.type) ? b.type.find((x) => x.type === BlockType.Text) ?? b : b; return { top: t.top, height: t.height }; };
      const spots: Spot[] = [];
      for (const b of view.viewportLineBlocks) {
        const l = doc.lineAt(b.from), n = l.number - 1; if (hiddenAt(h, l.from)) continue;
        spots.push({ line: n, ...box(n), x: Math.round(Math.max(0, columns(leadOf(l.text)) - h.pad) * col) });
      }
      const hidden = (n: number) => n >= doc.lines || !!hiddenAt(h, doc.line(n + 1).from), s = this.core.state.settings;
      let doneHidden = 0;
      if (s.hideDone) L.forEach((l) => { if ((l.type === "task" || l.type === "group") && (l.done || /(?:^| )done(?: |$)/.test(page.rows[l.line]?.cls ?? "")) && hidden(l.line) && (zoomedOut || (l.line > this.root! && l.line <= L[this.root!].end)) && !this.folded(L, l)) doneHidden++; });
      const now = Date.now(); for (const [k, t] of this.flashes) if (t < now) this.flashes.delete(k);
      return {
        page, spots, col, width: this.host.clientWidth, phone: this.phone, touch: isTouch(), pad: h.pad, root: this.root, hidden, doneHidden,
        outlined: L.some((l) => l.kids && l.type !== "code" && !hidden(l.line)), bottomOf: (n) => { const b = box(n); return b.top + b.height; },
        caret: view.hasFocus ? doc.lineAt(state.selection.main.head).number - 1 : -1, focused: view.hasFocus, empty: span.from > span.to, blank: doc.length === 0,
        slots: new Map(this.slotEls), tray: this.tray, flash: new Map(this.flashes),
      };
    },
    write: (shot: Shot) => { this.shot = shot; this.tell(); },
  };
  private folded(L: Line[], l: Line) { const f = this.doc.folded; for (let a = l.parent; a >= 0; a = L[a].parent) if (f[L[a].key] && a !== this.root) return true; return false; }
  get isArmed() { return this.armed; }
  slotFor(line: number, kind: Slot["kind"]) { return this.shot?.slots.get(slotId({ line, kind })); }

  /** The countdown and the band: read from the core's clock and written straight to the page, four times a second. */
  tick() {
    if (this.gone || document.hidden) return;
    const m = Math.floor(Date.now() / 60000); if (m !== this.minute) { const first = !this.minute; this.minute = m; if (!first) this.refresh(); }
    this.paintClock();
  }
  paintClock() {
    const c = this.core.clock(), page = this.host.closest(".lg-page"); if (!c || !page) return;
    page.querySelectorAll<HTMLElement>("[data-clock]").forEach((el) => { if (el.textContent !== c.text) el.textContent = c.text; });
    page.querySelectorAll<HTMLElement>("[data-fill]").forEach((el) => { el.style.transform = `scaleX(${Math.max(0, Math.min(1, c.frac)).toFixed(4)})`; });
  }

  // ─── Getting around ───
  caretLine() { return this.view.hasFocus ? this.view.state.doc.lineAt(this.view.state.selection.main.head).number - 1 : -1; }
  lineAtY(y: number) {
    const top = this.view.documentTop, s = this.shot?.spots; if (!s?.length) return -1;
    const hit = s.find((p) => y >= top + p.top && y < top + p.top + p.height);
    return hit ? hit.line : -1;
  }
  hover(line: number) { if (line !== this.hoverLine) { this.hoverLine = line; this.tell(); } }
  focus(line?: number, col?: number) {
    if (this.shot?.empty || shownSpan(this.view.state).from > shownSpan(this.view.state).to) this.firstStep();
    else if (line != null && line >= 0) { const l = this.view.state.doc.line(Math.min(this.view.state.doc.lines, line + 1)); this.view.dispatch({ selection: { anchor: Math.min(l.to, l.from + (col ?? l.length)) }, scrollIntoView: true }); }
    this.view.focus();
  }
  focusEnd() { const s = shownSpan(this.view.state); if (s.from > s.to) this.firstStep(); else this.view.dispatch({ selection: { anchor: s.to }, scrollIntoView: true }); this.view.focus(); }
  /** A zoomed line with nothing under it: writing starts on a new line inside it. */
  firstStep() {
    const d = this.doc, L = this.core.lines(d), r = this.root; if (r == null || !L[r]) return;
    const { doc } = this.view.state, pad = L[r].ind + 2, below = r + 2 <= doc.lines ? doc.line(r + 2) : null;
    let at: number;
    if (below && !below.text.trim() && columns(below.text) >= pad) at = below.to;
    else { const end = doc.line(r + 1).to; at = end + 1 + pad; this.view.dispatch({ changes: { from: end, insert: "\n" + " ".repeat(pad) }, annotations: [structural.of(true), Transaction.addToHistory.of(false)] }); }
    const next = this.view.state.doc, on = next.lineAt(at).number - 1, hidden: boolean[] = [];
    for (let i = 0; i < next.lines; i++) hidden.push(i !== on);
    this.view.dispatch({ effects: setHidden.of({ hidden, pad }), selection: { anchor: at } });
  }
  /** Opens whatever hides a line, brings it into view and, if asked, glows it once. */
  reveal(line: number, o: { flash?: boolean } = {}) {
    const d = this.doc, L = this.core.lines(d), l = L[line]; if (!l) return false;
    if (d.zoom && (this.root == null || line <= this.root || line > L[this.root].end)) this.run({ do: "zoom", docId: d.id, key: null });
    for (let a = l.parent; a >= 0; a = L[a].parent) if (d.folded[L[a].key]) this.run({ do: "fold", docId: d.id, key: L[a].key, on: false });
    const pos = this.view.state.doc.line(line + 1).from;
    if (hiddenAt(this.view.state.field(hiddenField), pos)) return false;
    this.view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    if (o.flash) this.flash(line);
    return true;
  }
  flash(line: number) { this.flashes.set(line, Date.now() + 1700); this.measure(); setTimeout(() => { if (!this.gone) this.measure(); }, 1750); }
  zoom(key: string | null, from?: number) {
    this.run({ do: "zoom", docId: this.docId, key });
    if (from != null) this.focus(from); else { const s = shownSpan(this.view.state); if (s.from > s.to) { if (!isTouch()) this.focus(); } else { this.view.dispatch({ selection: { anchor: this.view.state.doc.lineAt(s.from).to } }); if (!isTouch()) this.view.focus(); } }
  }
}
