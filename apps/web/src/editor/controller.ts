// Holds one page's CodeMirror view and keeps it and the core saying the same thing. The view's document is the page's
// text; everything drawn beside it (answers, bullets, bands) is read from `shot`, which is rebuilt after each layout.
import { history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state";
import { BlockType, EditorView, keymap, placeholder } from "@codemirror/view";
import { itemOf, type ActionPart, type Command, type CommandResult, type Core, type Doc, type Line, type Row } from "@dynadoro/core";
import { Merge } from "@dynadoro/sync/merge";
import type { CaretMark, LedgerProps } from "../shell/ports";
import { baseKeys } from "./basekeys";
import { clipboard, keys } from "./commands";
import { drawnCaret } from "./caret";
import { lineColours, movingField, redraw, keepBreak, setSlots, slotField, slotId, type Slot } from "./decorate";
import { DateTyping, typeBang, wordsEnd } from "./dates";
import { dateEnds, external, hiddenAt, hiddenField, hiding, setHidden, structural, shownSpan, textEnd, textStart } from "./hidden";
import { tokenAt, type Token } from "./gestures";
import { columns, diffText, leadOf } from "./text";

export type Props = Omit<LedgerProps, "ref" | "core" | "doc">;
export type Suggestion = NonNullable<ReturnType<Core["suggest"]>>["items"][number] & { dot?: string };
export interface Page { doc: Doc; lines: Line[]; rows: (Row | undefined)[]; marks: string[] }
export interface Spot { line: number; top: number; height: number; x: number }
/** What the layers around the text are drawn from. */
export interface Shot {
  page: Page; spots: Spot[]; width: number; col: number; phone: boolean; touch: boolean; outlined: boolean; pad: number; root: number | null;
  hidden(line: number): boolean; bottomOf(line: number): number; caret: number; focused: boolean; empty: boolean; blank: boolean;
  slots: Map<string, HTMLElement>; tray: number; flash: Map<number, number>;
  /** Where the suggestions, or the offer to open the link the caret is in, hang from. */
  hang: { left: number; top: number; token: Token | null } | null;
}
const coarse = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null;
export const isTouch = () => !!coarse?.matches;
export const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const PHONE = 560, PAUSE = 1200;

const LINES: Record<string, [string, string]> = {
  plan: ["Standup - 15m\nWrite proposal - 2p\n  pomodoros, with a break between. Notes go on any line\nlunch - 45m\nInbox zero - 20m\n\n? finish", "What's the smallest next step? Give it a number.\n  e.g. Outline the first section - 20m"],
  project: ["Research - 3p\n  competitors, pricing pages, reviews\nFirst draft - 4p\nReply to Sam - 15m\n\n? left", "What's the smallest next step? Give it a number.\n  e.g. Outline the first section - 1p"],
};
export const emptyBranch = (kind: string) => LINES[kind][1];

export class Controller {
  view!: EditorView; docId = ""; shot: Shot | null = null; hoverLine = -1; /** The key row's height while it's up: it covers what's behind it. */ keyRow = 0;
  /** While the mouse is down, marks keep still so the text doesn't shift under a selection. */
  holdMarks = false; heldHead = -1;
  /** What `#` or `[[` could finish as, and which one is picked. */
  suggest: { from: number; to: number; items: Suggestion[]; i: number } | null = null;
  private base = ""; private quietly = 0; private sig = ""; private off: () => void; private subs = new Set<() => void>();
  private slotEls = new Map<string, HTMLElement>(); private slots: Slot[] = []; private tray = -1; private flashes = new Map<number, number>();
  private states = new Map<string, EditorState>(); private memo: { doc: unknown; version: number; stamp: number; held: Doc | null; plan: unknown; page: Page } | null = null;
  private settleT = 0; private typedAt = 0; /** The zoomed line, or null. Always current; `shot.root` is what was last drawn. */ root: number | null = null; private attrs = new Compartment(); private placed = false; private landing: { line?: number } | null = null; private viewRaf = 0;
  private marksMemo: { page: Page; key: string; v: ReturnType<Controller["marks"]> } | null = null; private phone = false; private ticker = 0; private minute = Math.floor(Date.now() / 60000); private visOff: () => void;

  /** A date being typed after a `!` (dates.ts). */
  readonly typing = new DateTyping(this); get bang() { return this.typing.bang; }

  constructor(readonly core: Core, readonly host: HTMLElement, docId: string, public props: Props) {
    this.docId = docId; this.base = this.doc.text;
    this.phone = host.clientWidth > 0 && host.clientWidth < PHONE;
    this.view = new EditorView({ parent: host, state: this.freshState(), dispatchTransactions: (trs, view) => this.take(trs, view) });
    this.sig = this.viewSig(); this.project(false);
    this.off = core.subscribe((why) => { this.fromCore(why); this.syncTicker(); });
    const onVis = () => { this.syncTicker(); this.measure(); };
    document.addEventListener("visibilitychange", onVis);
    this.visOff = () => document.removeEventListener("visibilitychange", onVis);
    this.syncTicker();
  }
  /** The clock on the page stops while nobody can see it, and is right again the moment they can. */
  private syncTicker() {
    const active = !document.hidden;
    if (active && !this.ticker) {
      this.ticker = window.setInterval(() => this.tick(), 250);
      this.tick();
    } else if (!active && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = 0;
    }
  }
  destroy() { this.typing.stop(true); this.off(); this.visOff(); clearInterval(this.ticker); this.ticker = 0; clearTimeout(this.settleT); clearTimeout(this.unseenT); cancelAnimationFrame(this.viewRaf); this.view.destroy(); }
  get touch() { return !!this.props.touch; }

  // ─── For React: the layers re-render when the snapshot changes ───
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getShot = () => this.shot;
  private n = 0; getTick = () => this.n;
  tell() { this.n++; for (const f of this.subs) f(); }

  get doc(): Doc { const d = this.core.doc(this.docId); if (!d) throw new Error(`no page ${this.docId}`); return d; }
  get text() { return this.view.state.doc.toString(); }

  private content() {
    // A phone's keyboard keeps its autocorrect and capitals; on a desk the page is left as it's typed.
    const on = this.touch;
    return EditorView.contentAttributes.of({ "aria-label": "Page", spellcheck: String(on), autocorrect: on ? "on" : "off", autocapitalize: on ? "sentences" : "off", translate: "no" });
  }
  private freshState() {
    const d = this.doc, slots = slotField(this);
    return EditorState.create({
      doc: d.text, selection: { anchor: 0 },
      extensions: [
        dateEnds.of((s, l) => wordsEnd(this, s, l)), hiding(() => this.touch), typeBang(this), slots, keepBreak(slots), movingField, lineColours(this), drawnCaret(this), history({ newGroupDelay: 1500, minDepth: 500 }), this.attrs.of(this.content()),
        Prec.high(keymap.of(keys(this))), keymap.of([...historyKeymap, ...baseKeys]), EditorView.lineWrapping, clipboard(this), placeholder(() => this.hint()),
        EditorView.scrollMargins.of(() => { const b = this.bars(); return { top: b.top + 12, bottom: b.bottom + 24 }; }),
        EditorView.domEventHandlers({
          pointerdown: () => { this.placed = true; }, beforeinput: () => { this.placed = true; }, keydown: (e) => { if (!e.metaKey && !e.ctrlKey) this.placed = true; },
          blur: () => { this.suggest = null; if (!this.touch || !this.view.composing) this.typing.stop(); setTimeout(() => { if (!this.gone && !this.view.hasFocus) this.project(false); }, 0); },
          compositionend: () => { setTimeout(() => { this.catchUp(); this.agree(); }, 0); },
        }),
        EditorState.tabSize.of(2),
      ],
    });
  }
  private get gone() { return !this.view.dom.isConnected; }
  private hint() { const el = document.createElement("span"); el.className = "lg-ph";
    const intro = document.createElement("span"); intro.className = "lg-eg"; intro.textContent = this.doc.kind === "plan" ? "Write your day here, like:" : "Write what needs doing, like:"; el.append(intro);
    for (const l of LINES[this.doc.kind][0].split("\n")) { const row = document.createElement("span"); row.style.setProperty("--n", String(columns(leadOf(l)))); row.textContent = l.trim(); el.append(row); }
    return el;
  }

  /** Another page in the same place. Its caret and undo history are kept for when you come back. */
  show(docId: string) {
    if (docId === this.docId) return;
    this.typing.stop(true); this.states.delete(this.docId); this.states.set(this.docId, this.view.state);
    if (this.states.size > 12) this.states.delete(this.states.keys().next().value!);
    this.docId = docId; this.tray = -1; this.flashes.clear(); this.slots = []; this.memo = null; this.landing = null; this.placed = false;
    const kept = this.states.get(docId);
    this.view.setState(kept ?? this.freshState()); this.base = this.text;
    if (kept && this.text !== this.doc.text) this.applyCore("sync");
    this.sig = this.viewSig(); this.project(false);
  }
  set(props: Props) {
    const was = this.props; this.props = props;
    if (was.touch !== props.touch) { this.view.dispatch({ effects: this.attrs.reconfigure(this.content()) }); this.placeSlots(); }
    if (was.search?.q !== props.search?.q || was.tag !== props.tag) this.sync(); else if (was.search?.current !== props.search?.current || was.focusMode !== props.focusMode) this.refresh();
  }

  // ─── The two copies of the text ───
  private take(trs: readonly Transaction[], view: EditorView) {
    const mine = trs.some((t) => t.docChanged && !t.annotation(external));
    if (mine) { this.typedAt = Date.now(); this.push(trs[trs.length - 1].state.doc.toString()); }
    const typed = trs.some((t) => t.docChanged && (t.isUserEvent("input.type") || t.isUserEvent("delete")));
    if (trs.some((t) => t.docChanged || t.selection)) this.typing.look(trs[trs.length - 1].state, mine && typed);
    view.update(trs);
    if (trs.some((t) => t.docChanged)) this.stayOut();
    if (mine) {
      this.sig = this.viewSig();
      this.agree();
      this.catchUp();
    }
    this.offer(trs);
    if (trs.some((t) => t.docChanged || t.selection)) this.typing.show();
    this.placeSlots();
  }
  /** A change can leave the caret past a line's words, in its dates: it goes back to where they end. */
  private stayOut() {
    const { state } = this.view, s = state.selection.main, l = state.doc.lineAt(s.head); if (!s.empty || this.view.composing) return;
    const e = textEnd(state, l); if (s.head > e) this.view.dispatch({ selection: { anchor: e } });
  }
  private mentionSuggest(raw: string, pos: number, lineIndex: number): { from: number; to: number; items: Suggestion[] } | null {
    const people = this.props.mentions;
    if (!people?.length) return null;
    if (this.page(this.view.state).lines[lineIndex]?.type === "code") return null;
    const before = raw.slice(0, pos), after = raw.slice(pos);
    const m = before.match(/(?:^|[\s(])@([\p{L}\p{N}_-]*)$/u);
    if (!m) return null;
    const q = m[1]!.toLowerCase();
    const space = !after || !/^[\s)]/.test(after) ? " " : "";
    const items = people
      .filter((p) => !q || p.handle.includes(q) || p.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const ra = !q ? 0 : a.handle.startsWith(q) ? 0 : a.name.toLowerCase().startsWith(q) ? 1 : 2;
        const rb = !q ? 0 : b.handle.startsWith(q) ? 0 : b.name.toLowerCase().startsWith(q) ? 1 : 2;
        return ra - rb || a.handle.localeCompare(b.handle);
      })
      .slice(0, 8)
      .map((p) => ({ insert: `@${p.handle}${space}`, label: `@${p.handle}`, hint: p.name, dot: p.color }));
    return items.length ? { from: pos - m[1]!.length - 1, to: pos, items } : null;
  }
  // Suggestions come up as you type; moving the caret puts them away.
  private offer(trs: readonly Transaction[]) {
    const typed = trs.some((t) => t.docChanged && (t.isUserEvent("input.type") || t.isUserEvent("delete"))), moved = trs.some((t) => t.selection || t.docChanged); if (!moved) return;
    const s = this.view.state.selection.main, l = this.view.state.doc.lineAt(s.head), was = this.suggest;
    const allow = typed && s.empty && (this.touch || !this.view.composing);
    const got = allow ? (this.core.suggest(l.text, s.head - l.from, this.docId, l.number - 1) ?? this.mentionSuggest(l.text, s.head - l.from, l.number - 1)) : null;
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
    if (this.doc.text !== this.text) { this.waiting = why === "sync" ? "sync" : "local"; this.catchUp(); } else this.sync(false, why === "sync");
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
    this.base = to; this.sync(true, why === "sync");
  }
  /** Runs a command and puts the caret where it belongs afterwards: `line` keeps the same place in the same words. */
  run(cmd: Command, place?: (r: CommandResult) => { line: number; fromEnd: number; span?: number } | null): CommandResult {
    this.quietly++;
    let r: CommandResult;
    try { r = this.core.dispatch(cmd); } finally { this.quietly--; }
    this.props.onResult?.(r, cmd);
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
  /** A button in the answers. A split puts the caret on the line it made. */
  act(part: ActionPart) {
    const r = this.run(part.cmd, (x) => (part.cmd.do === "split" && x.line != null ? { line: x.line, fromEnd: 0 } : null));
    if (part.cmd.do === "split" && r.ok) this.view.focus();
  }

  /** "today 9:00" on a project step goes to its line in that plan, the way a link to it would. */
  goTo(p: { docId: string; line: number }) {
    if (this.props.onGoTo) return this.props.onGoTo(p.docId, p.line);
    const d = this.core.doc(p.docId), l = d && this.core.lines(d)[p.line]; if (d) this.props.onOpenLink([d.name, ...(l ? [...l.path, l.title] : [])].join(" › "));
  }

  // ─── What shows ───
  private viewSig() { const d = this.doc; return [d.zoom ?? "", JSON.stringify(d.folded), this.core.state.settings.hideDone, this.props.search?.q ?? "", this.props.tag ?? ""].join("\u0000"); }
  /** The core may have changed anything: look at folds, zoom, search and answers again. `theirs`: another device did it. */
  sync(keep = false, theirs = false) {
    const s = this.viewSig(), moved = s !== this.sig; this.sig = s;
    // A fold made on another device doesn't take the line you're on.
    if (moved) { this.project(theirs); this.land(); } else if (keep || this.core.state.settings.hideDone) this.project(true); else this.refresh();
  }
  /** An edit can put lines under a fold, or out from under one. What shows is always what the core says shows. */
  private agree() {
    const d = this.doc, { state } = this.view, h = state.field(hiddenField); if (this.gone || this.view.composing || d.text !== this.text) return;
    if (!h.ranges.length && !d.zoom && !this.props.search?.q.trim() && !this.core.state.settings.hideDone && !Object.values(d.folded).some(Boolean)) return;
    const v = this.core.view(d, this.filter()); for (let i = 0; i < state.doc.lines; i++) if (v.hidden[i] !== !!hiddenAt(h, state.doc.line(i + 1).from)) return this.project(true);
  }
  /** Works out which lines show. `keep`: the caret's own line doesn't go from under it; one that's done waits for a pause in the typing. */
  project(keep: boolean) {
    const { state } = this.view, d = this.doc; if (d.text !== this.text) return this.refresh();
    const v = this.core.view(d, this.filter()), hidden = v.hidden.slice(0, state.doc.lines);
    for (let i = hidden.length; i < state.doc.lines; i++) hidden.push(i < v.from || i > v.to);
    const zoomed = v.root != null && v.root >= 0, L = this.core.lines(d);
    let pad = 0;
    if (zoomed) { let min = Infinity; for (let i = v.from; i <= v.to; i++) if (L[i] && L[i].ind >= 0 && !(L[i].type === "sub" && L[i].at === v.root)) min = Math.min(min, L[i].ind); pad = min === Infinity ? L[v.root!].ind + 2 : min; }
    const caretLine = state.doc.lineAt(state.selection.main.head).number - 1, was = state.field(hiddenField), shown = (n: number) => !hiddenAt(was, state.doc.line(n + 1).from);
    // The blank line you're about to write on isn't in the branch yet, but it's where you are.
    if (this.view.hasFocus && zoomed && caretLine > v.to && !state.doc.line(caretLine + 1).text.trim()) {
      let all = true; for (let i = v.to + 1; i <= caretLine; i++) if (state.doc.line(i + 1).text.trim()) all = false;
      if (all && columns(state.doc.line(caretLine + 1).text) >= pad) for (let i = v.to + 1; i <= caretLine; i++) hidden[i] = false;
    }
    let wait = 0;
    if (keep && this.view.hasFocus && hidden[caretLine] && shown(caretLine)) { hidden[caretLine] = false; if (this.core.state.settings.hideDone && !this.props.search) wait = 400; }
    clearTimeout(this.settleT); this.settleT = 0;
    if (wait) this.settleT = window.setTimeout(this.settle, wait);
    this.root = zoomed ? v.root : null;
    const effect = setHidden.of({ hidden, pad, last: v.to });
    this.view.dispatch({ effects: effect });
    // A caret left on a line that no longer shows goes to the one it's now under.
    const head = this.view.state.selection.main.head, r = hiddenAt(this.view.state.field(hiddenField), head), span = shownSpan(this.view.state);
    if (r && span.from <= span.to) this.view.dispatch({ selection: EditorSelection.cursor(Math.max(span.from, r.from - 1)) });
  }
  // Not mid-word: while you're typing, the line waits until you pause.
  private settle = () => {
    this.settleT = 0;
    if (this.gone) return;
    if (this.view.composing || (this.view.hasFocus && Date.now() - this.typedAt < PAUSE)) { this.settleT = window.setTimeout(this.settle, 400); return; }
    this.project(false);
  };
  private filter() { return { search: this.props.search?.q || undefined, tag: this.props.tag || undefined }; }
  refresh() { this.view.dispatch({ effects: redraw.of(null) }); }

  page(state: EditorState): Page {
    const stamp = Math.floor(Date.now() / 60000), m = this.memo, held = this.bang?.held ?? null, plan = this.core.dates.plan;
    if (m && m.doc === state.doc && m.version === this.core.version && m.stamp === stamp && m.held === held && m.plan === plan) return m.page;
    // While a date is being typed the page counts without those words.
    const text = state.doc.toString(), d = this.doc, doc = held ?? (d.text === text ? d : { ...d, text });
    const page = { doc, lines: this.core.lines(doc), rows: this.core.rows(doc), marks: this.core.marks(doc) };
    this.memo = { doc: state.doc, version: this.core.version, stamp, held, plan, page };
    return page;
  }
  /** What a tag filter or a search does to each line: stepped back, only there for context, matches in it. */
  marks(state: EditorState): { dim: boolean[] | null; hits: Map<number, [number, number][]> | null } {
    const page = this.page(state), { search, tag } = this.props, q = search?.q.trim() ?? "", key = `${q}|${tag ?? ""}`;
    if (this.marksMemo?.page === page && this.marksMemo.key === key) return this.marksMemo.v;
    let hits: Map<number, [number, number][]> | null = null;
    if (q) { hits = new Map(); for (const h of this.core.find(q, this.docId)) hits.set(h.line, h.ranges); }
    const v = { dim: q || tag ? this.core.view(page.doc, this.filter()).dim : null, hits }; this.marksMemo = { page, key, v }; return v;
  }
  /** A tag's own colour, from Settings → Tags; a nested tag takes its parent's. */
  ink = (tag: string) => { const t = tag.toLowerCase(), s = this.core.state.settings.tags?.find((x) => t === x.name || t.startsWith(x.name + "/")); return s && s.color !== "violet" ? `var(--tc-${s.color})` : null; };

  // ─── Room under lines ───
  /** Does this line's answer go under it? A long one does on a phone, so it never squeezes the words. */
  below(_line: number, row: Row) { return this.phone && row.parts.length === 1 && row.parts[0].k === "text" && row.parts[0].text.length > 12; }
  /** A phone answer in words ("ready when you are", "time's up") needs more room beside the line than a length does. */
  wide(row: Row) { return this.phone && row.parts.some((p) => p.k === "ask" || (p.k === "text" && p.tone === "wait")); }
  private placeSlots() {
    const { rows } = this.page(this.view.state), h = this.view.state.field(hiddenField), doc = this.view.state.doc, out: Slot[] = [];
    if (this.phone || this.touch) rows.forEach((row, line) => {
      if (!row || line >= doc.lines || hiddenAt(h, doc.line(line + 1).from)) return;
      if (this.below(line, row)) out.push({ line, kind: "answer" });
      else if (line === this.tray || !!row.band) out.push({ line, kind: "tray" });
    });
    if (out.length === this.slots.length && out.every((s, i) => s.line === this.slots[i].line && s.kind === this.slots[i].kind)) return;
    this.slots = out; this.view.dispatch({ effects: setSlots.of(out) });
  }
  slotIn(id: string, el: HTMLElement) { this.slotEls.set(id, el); }
  slotOut(id: string, el: HTMLElement) { if (this.slotEls.get(id) === el) this.slotEls.delete(id); }
  /** Opens what a line can do, under it (a tap on its answer). */
  toggleTray(line: number) { this.tray = this.tray === line ? -1 : line; this.placeSlots(); this.refresh(); }

  // ─── Geometry ───
  measure() { this.view?.requestMeasure(this.measuring); if (this.view && document.hidden && !this.unseenT) this.unseenT = window.setTimeout(this.unseen, 50); }
  /** A covered window gets no animation frames, and the answers wait for one: they'd still be the old ones as it comes
   *  forward. So they're drawn without it. (Asking where something is makes CodeMirror do the measuring it has waiting.) */
  private unseenT = 0;
  private unseen = () => { this.unseenT = 0; if (!this.gone && document.hidden) this.view.coordsAtPos(this.view.viewport.from); };
  resized() { const phone = this.host.clientWidth > 0 && this.host.clientWidth < PHONE; if (phone !== this.phone) { this.phone = phone; this.tray = -1; this.placeSlots(); this.refresh(); } else this.view.requestMeasure(this.measuring); }
  private measuring = {
    key: this,
    read: (view: EditorView): Shot => {
      const { state } = view, page = this.page(state), h = state.field(hiddenField), L = page.lines, doc = state.doc, span = shownSpan(state);
      const fs = parseFloat(getComputedStyle(view.contentDOM).fontSize) || 17, col = fs * 0.8;
      const box = (n: number) => { const b = view.lineBlockAt(doc.line(n + 1).from), t = Array.isArray(b.type) ? b.type.find((x) => x.type === BlockType.Text) ?? b : b; return { top: t.top, height: t.height }; };
      const spots: Spot[] = [];
      for (const b of view.viewportLineBlocks) {
        const l = doc.lineAt(b.from), n = l.number - 1; if (hiddenAt(h, l.from)) continue;
        spots.push({ line: n, ...box(n), x: Math.round(Math.max(0, columns(leadOf(l.text)) - h.pad) * col) });
      }
      // This can be drawn again after the text has moved on, when these positions mean nothing to the view any more. Until
      // the next measure, what was last known is near enough.
      const known = new Map<number, number>(), low = spots.length ? spots[spots.length - 1].top + spots[spots.length - 1].height : 0;
      const bottomOf = (n: number) => { if (view.state.doc === doc) { const b = box(n); known.set(n, b.top + b.height); } return known.get(n) ?? low; };
      const hidden = (n: number) => n >= doc.lines || !!hiddenAt(h, doc.line(n + 1).from);
      const now = Date.now(); for (const [k, t] of this.flashes) if (t < now) this.flashes.delete(k);
      return {
        page, spots, col, width: this.host.clientWidth, phone: this.phone, touch: this.touch, pad: h.pad, root: this.root, hidden,
        outlined: L.some((l) => (l.kids || (this.phone && this.root != null && l.parent === this.root && l.type !== "q" && l.type !== "blank")) && l.type !== "code" && !hidden(l.line)), bottomOf,
        caret: view.hasFocus ? doc.lineAt(state.selection.main.head).number - 1 : -1, focused: view.hasFocus, empty: span.from > span.to, blank: doc.length === 0,
        slots: new Map(this.slotEls), tray: this.tray, flash: new Map(this.flashes), hang: this.hanging(),
      };
    },
    write: (shot: Shot) => { this.shot = shot; this.tell(); this.seen(); },
  };
  private hanging(): Shot["hang"] {
    const { state } = this.view, s = state.selection.main; let token: Token | null = null;
    if (!this.suggest) { if (!this.view.hasFocus || !s.empty || this.view.composing) return null; token = tokenAt(this, s.head); if (!token || s.head <= token.from || s.head >= token.to) return null; }
    const at = this.view.coordsAtPos(this.suggest ? this.suggest.from : token!.from, 1), box = this.host.getBoundingClientRect(), wide = token ? 180 : 280;
    return at && { left: Math.max(0, Math.min(at.left - box.left, box.width - wide)), top: at.bottom - box.top + 5, token };
  }
  /** ⌘T: the line the timer asks about, with its answers focused. They may not be drawn yet, so `reachAsk` runs after each drawing. */
  focusAsk(): boolean {
    const a = this.core.ask(); if (!a || a.docId !== this.docId || !this.bring(a.line)) return false;
    if (!this.sees(a.line)) this.view.dispatch({ effects: EditorView.scrollIntoView(this.view.state.doc.line(a.line + 1).from, { y: "center" }) });
    this.wantAsk = Date.now() + 1000; this.measure(); this.reachAsk(); return true;
  }
  private wantAsk = 0;
  reachAsk() {
    if (!this.wantAsk) return; const a = this.core.ask(); if (!a || a.docId !== this.docId || Date.now() > this.wantAsk) { this.wantAsk = 0; return; }
    const b = this.host.closest(".lg")?.querySelector<HTMLElement>(`[data-ask="${a.line}"] .ask-b`); if (!b) return;
    this.wantAsk = 0; b.focus({ preventScroll: true });
    // On a phone the answers are under the line, which can put them behind the bar.
    if (b.getBoundingClientRect().bottom > innerHeight - this.bars().bottom) b.scrollIntoView({ block: "center" });
  }
  /** Answered from the keyboard: the caret goes back to the line first, so it's where you are when the line changes. */
  answer(cmd: Command, line: number) { this.focusLine(line); this.run(cmd); }
  slotFor(line: number, kind: Slot["kind"]) { return this.shot?.slots.get(slotId({ line, kind })); }

  /** The countdown and the band: read from the core's clock and written straight to the page, four times a second. */
  tick() {
    if (this.gone || document.hidden) return;
    const m = Math.floor(Date.now() / 60000); if (m !== this.minute) { this.minute = m; this.refresh(); }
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
  /** The item at a height: a subline there stands for its own. */
  itemAtY(y: number) { const n = this.lineAtY(y); return n < 0 ? n : itemOf(this.page(this.view.state).lines, n); }
  /** The keyboard came up or the bars moved: the line being written on stays in sight. */
  keepInSight() { if (this.view.hasFocus && !this.view.composing) this.view.dispatch({ effects: EditorView.scrollIntoView(this.view.state.selection.main.head) }); }
  hover(line: number) { if (line !== this.hoverLine) { this.hoverLine = line; this.tell(); } }
  /** What's covered at the top and bottom of the window: by the shell's fixed bars, the keyboard, and the key row on it. */
  private bars() {
    const cs = getComputedStyle(this.host.parentElement!), vv = window.visualViewport, whole = !vv || vv.scale > 1.01, top = whole ? 0 : vv.offsetTop, foot = whole ? 0 : Math.max(0, innerHeight - vv.offsetTop - vv.height);
    return { top: Math.max(top, parseFloat(cs.scrollMarginTop) || 0), bottom: this.keyRow ? foot + this.keyRow : Math.max(foot, parseFloat(cs.scrollMarginBottom) || 0) };
  }
  private seen() { if (!this.viewRaf) this.viewRaf = requestAnimationFrame(() => { this.viewRaf = 0; if (!this.gone) this.props.onView?.(); }); }
  private get nothing() { const s = shownSpan(this.view.state); return s.from > s.to; }
  focus(where: "last" | "end" = "last") {
    if (this.nothing) this.firstStep(); else if (where === "end") { this.placed = false; this.view.dispatch({ selection: { anchor: shownSpan(this.view.state).to }, scrollIntoView: true }); }
    this.view.focus();
  }
  /** Caret on a line, which is opened if something hides it and scrolled to only if it's out of view. */
  focusLine(line: number, o: { col?: number; glow?: boolean } = {}) {
    if (!this.bring(line)) return this.focus();
    const l = this.view.state.doc.line(line + 1), pos = Math.min(l.to, Math.max(textStart(this.view.state, l), l.from + (o.col ?? l.length))), sees = this.sees(line); this.placed = false;
    this.view.dispatch({ selection: { anchor: pos }, effects: sees ? [] : EditorView.scrollIntoView(pos, { y: "center" }) }); this.view.focus(); if (o.glow) this.flash(line);
  }
  reveal(line: number, o: { glow?: boolean } = {}) {
    if (!this.bring(line)) return;
    if (!this.sees(line)) this.view.dispatch({ effects: EditorView.scrollIntoView(this.view.state.doc.line(line + 1).from, { y: "center" }) });
    if (o.glow) this.flash(line);
  }
  /** Opens whatever hides a line: a zoom, folds, hide done. */
  private bring(line: number) {
    const { doc } = this.view.state; if (line < 0 || line >= doc.lines) return false;
    const out = () => !!hiddenAt(this.view.state.field(hiddenField), doc.line(line + 1).from);
    if (out()) { this.run({ do: "reveal", docId: this.docId, line }); if (out()) this.project(false); }
    return !out();
  }
  sees(line: number) {
    const { state } = this.view; if (line < 0 || line >= state.doc.lines) return false;
    const pos = state.doc.line(line + 1).from; if (hiddenAt(state.field(hiddenField), pos)) return false;
    const b = this.view.lineBlockAt(pos), top = this.view.documentTop + b.top, bars = this.bars();
    return top + b.height > bars.top + 8 && top < innerHeight - bars.bottom - 8;
  }
  /** The line the person put the caret on themselves, or null: a caret we placed doesn't say where they want to start. */
  placedLine() { return this.placed ? this.view.state.doc.lineAt(this.view.state.selection.main.head).number - 1 : null; }
  selectedText() { const { state } = this.view, s = state.selection.main, t = state.sliceDoc(s.from, s.to); return t.includes("\n") ? "" : t.trim(); }
  mark(): CaretMark { const s = this.view.state.selection.main; return { docId: this.docId, anchor: s.anchor, head: s.head }; }
  restore(mark: CaretMark) {
    const m = mark as { docId?: string; anchor: number; head: number } | null; if (!m || m.docId !== this.docId) return;
    const at = (p: number) => Math.min(this.view.state.doc.length, p); this.view.dispatch({ selection: { anchor: at(m.anchor), head: at(m.head) } }); this.view.focus(); this.placed = true;
  }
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
  flash(line: number) { this.flashes.set(line, Date.now() + 1700); this.measure(); setTimeout(() => { if (!this.gone) this.measure(); }, 1750); }
  /** Asks the shell to open a line (or go back up). It sets the page's zoom, and the caret follows when that arrives. */
  zoom(key: string | null, from?: number) { this.landing = { line: from }; this.props.onZoom(key); }
  private land() {
    const to = this.landing; if (!to) return; this.landing = null;
    if (this.nothing) { if (!this.touch) this.focus(); return; }
    const { state } = this.view, l = state.doc.line(to.line != null ? Math.min(state.doc.lines, to.line + 1) : state.doc.lineAt(shownSpan(state).from).number);
    this.view.dispatch({ selection: { anchor: l.to } }); this.placed = true; if (!this.touch) this.view.focus();
  }
}
