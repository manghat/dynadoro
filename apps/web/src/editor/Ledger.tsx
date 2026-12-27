// The page you write on. <Ledger core doc /> puts CodeMirror in the middle and draws the rest around it: bands behind the
// running line, bullets and guides, the answers. See docs/WEBAPP.md and docs/OUTLINE.md.
import type { Core, Doc, Line, Row } from "@dynadoro/core";
import { ChevronDown, ChevronLeft, GripVertical, Play } from "lucide-react";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { createPortal } from "react-dom";
import { Answer, keepCaret, say, Tray } from "./Answers";
import { runCommand, zoomOut, type EditorCommand } from "./commands";
import { calm, Controller, emptyBranch, type Props, type Shot, type Spot } from "./controller";
import { follow, gestures, SWIPE_W, tokenAt, type Swipe } from "./gestures";
import { structural } from "./hidden";
import { KeyRow, useKeyboard } from "./KeyRow";
import { leadOf } from "./text";
import "./ledger.css";

export interface LedgerHandle {
  /** Puts the caret on a page line (at its end, or at `col`), or just focuses the page. */
  focus(line?: number, col?: number): void; focusEnd(): void;
  /** Opens whatever hides a line, scrolls to it and, with `flash`, glows it once. False when it can't be shown. */
  reveal(line: number, o?: { flash?: boolean }): boolean;
  run(command: EditorCommand): void;
  /** The page line the caret is on, or -1 when the page isn't focused. */
  caretLine(): number;
  /** Focuses the answers of a line that asks "done?" (⌘T). False when none does. */
  focusAsk(): boolean;
  element: HTMLElement | null;
}
export interface LedgerProps extends Props { core: Core; doc: Doc; autoFocus?: boolean; className?: string; ref?: Ref<LedgerHandle> }

export function Ledger({ core, doc, autoFocus, className, ref, ...props }: LedgerProps) {
  const root = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), [c, setC] = useState<Controller | null>(null), [swipe, setSwipe] = useState<Swipe | null>(null), close = useRef(() => {});
  useLayoutEffect(() => {
    const ctrl = new Controller(core, host.current!, doc.id), g = gestures(ctrl, page.current!, setSwipe), ro = new ResizeObserver(() => ctrl.resized()); ro.observe(host.current!); close.current = g.closeSwipe;
    setC(ctrl); if (autoFocus) ctrl.focusEnd();
    return () => { ro.disconnect(); g.stop(); ctrl.destroy(); setC(null); };
    // One controller for the life of the page area; a new page is shown in the same one.
  }, [core]);
  useLayoutEffect(() => { c?.show(doc.id); }, [c, doc.id]);
  useLayoutEffect(() => { c?.set(props); });
  useImperativeHandle(ref, () => ({
    focus: (l, col) => c?.focus(l, col), focusEnd: () => c?.focusEnd(), reveal: (l, o) => c?.reveal(l, o) ?? false, run: (x) => { if (c) { runCommand(c, x); c.view.focus(); } }, caretLine: () => c?.caretLine() ?? -1,
    focusAsk: () => { const b = root.current?.querySelector<HTMLElement>(".aq.open .aq-b, .aq .aq-b"); b?.focus(); return !!b; }, element: root.current,
  }), [c]);
  useSyncExternalStore(c?.subscribe ?? nothing, c?.getTick ?? zero);
  const s = c?.shot ?? null, keys = useKeyboard(!!s?.focused, !!s?.touch);
  useEffect(() => { props.onKeyboard?.(keys); }, [keys]);
  // Zooming feels like opening a page: a short slide in the direction you went.
  const zoom = useRef<string | null>(doc.zoom), zoomed = c?.docId === doc.id ? (core.doc(doc.id)?.zoom ?? null) : null;
  useLayoutEffect(() => {
    const was = zoom.current; zoom.current = zoomed; if (was === zoomed || calm() || !page.current) return;
    page.current.animate([{ opacity: 0, transform: `translateX(${zoomed && (!was || zoomed.startsWith(was)) ? 10 : -10}px)` }, {}], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [zoomed]);
  useLayoutEffect(() => { c?.paintClock(); });
  return <div ref={root} className={`lg${s?.phone ? " phone" : ""}${s?.touch ? " touch" : ""}${s?.outlined ? " outlined" : ""}${s?.page.lines.length && core.state.settings.focusMode && core.run()?.docId === doc.id ? " focusing" : ""} ${className ?? ""}`}>
    {c && s?.root != null && <Heading c={c} s={s} />}
    {c && props.tag && <Filter c={c} tag={props.tag} s={s} />}
    <div ref={page} className="lg-page">
      <div className="lg-under" aria-hidden>{s && c && <Bands s={s} />}</div>
      <div ref={host} className="lg-ed" />
      {c && s && <div className="lg-over"><Gutter c={c} s={s} hover={c.hoverLine} /><Answers c={c} s={s} />{swipe && <SwipeLayer c={c} s={s} w={swipe} close={() => close.current()} />}{!keys && <Suggest c={c} />}<Chip c={c} s={s} /></div>}
      {c && s?.empty && <button type="button" className="lg-first" onClick={() => c.focus()}>{emptyBranch(doc.kind)}</button>}
    </div>
    {c && s && <Slots c={c} s={s} />}
    {!!s?.doneHidden && <div className="lg-donebar"><span>{s.doneHidden} done, hidden</span><button type="button" title="Show done lines  ⇧⌘H" onMouseDown={keepCaret} onClick={() => c!.run({ do: "hideDone", on: false })}>Show</button></div>}
    {c && s && <Speak c={c} s={s} />}
    {c && keys && <KeyRow c={c} />}
  </div>;
}
const nothing = () => () => {}, zero = () => 0;

/** The running line's band (its fill is moved by `Controller.paintClock`), a glow on a line you arrived at, code panels. */
function Bands({ s }: { s: Shot }) {
  return <>{s.spots.map((p) => {
    const row = s.page.rows[p.line], l = s.page.lines[p.line], at = { transform: `translateY(${p.top}px)`, height: p.height };
    if (l?.type === "code" && l.fence === "open") return <div key={p.line} className="lg-codebg" style={{ transform: `translate(${p.x}px, ${p.top}px)`, height: s.bottomOf(Math.min(l.end, s.page.lines.length - 1)) - p.top, width: `calc(100% - ${p.x}px)` }} />;
    if (s.flash.has(p.line)) return <div key={`f${p.line}`} className="band glow" style={at} />;
    return row?.band ? <div key={p.line} className={`band ${row.band}${/paused/.test(row.cls) ? " paused" : ""}`} style={at}>{row.band.startsWith("now") && <i data-fill />}</div> : null;
  })}</>;
}
function Gutter({ c, s, hover }: { c: Controller; s: Shot; hover: number }) {
  const { lines: L, doc } = s.page;
  return <div className="lg-gut">{s.spots.map((p) => {
    const l = L[p.line]; if (!l || l.type === "blank") return null;
    if (l.type === "code") return l.fence === "open" ? <Copy key={p.line} c={c} l={l} top={p.top} /> : null;
    const top = l.parent < 0 || l.parent === s.root, bullet = s.outlined && !(top && (!l.kids || l.type === "q")), shut = !!l.kids && (!!doc.folded[l.key] || !firstKid(s, l));
    return <Mark key={p.line} c={c} p={p} l={l} bullet={bullet} shut={shut} grip={hover === p.line && !s.touch} guide={l.kids && !shut ? s.bottomOf(lastKid(s, l)) - p.top - p.height : 0} phone={s.phone} />;
  })}</div>;
}
const firstKid = (s: Shot, l: Line) => { for (let i = l.line + 1; i <= l.end; i++) if (!s.hidden(i)) return true; return false; };
const lastKid = (s: Shot, l: Line) => { for (let i = l.end; i > l.line; i--) if (!s.hidden(i)) return i; return l.line; };
interface MarkProps { c: Controller; p: Spot; l: Line; bullet: boolean; shut: boolean; grip: boolean; guide: number; phone: boolean }
const Mark = memo(function Mark({ c, p, l, bullet, shut, grip, guide, phone }: MarkProps) {
  if (!bullet && !grip) return null;
  const at = { transform: `translate(${p.x}px, ${p.top}px)` }, fold = () => c.run({ do: "fold", docId: c.docId, key: l.key }), kids = !!l.kids, name = l.title || "this line";
  // A phone has room for one mark: a parent's is its chevron, which folds. Opening a line is a swipe, or in its tray.
  return <>
    {bullet && !(phone && kids) && <button type="button" data-grip={p.line} tabIndex={-1} className={`lg-bul${kids ? " par" : ""}${shut ? " shut" : ""}${grip ? " grip" : ""}`} style={at} title="Zoom in  ⌘.  ·  Drag to move" aria-label={`Open ${name}`} onMouseDown={keepCaret} onClick={(e) => { if (e.altKey && kids) fold(); else c.zoom(l.key); }}>{grip ? <GripVertical size={13} /> : <i />}</button>}
    {!bullet && grip && <button type="button" data-grip={p.line} tabIndex={-1} className="lg-bul grip" style={at} title="Drag to move" aria-label={`Move ${name}`} onMouseDown={keepCaret}><GripVertical size={13} /></button>}
    {bullet && kids && <button type="button" data-grip={phone ? p.line : undefined} className={`lg-fold${shut ? " shut" : ""}${grip ? " hov" : ""}`} style={at} title={shut ? "Unfold" : "Fold"} aria-label={`${shut ? "Unfold" : "Fold"} ${name}`} aria-expanded={!shut} onMouseDown={keepCaret} onClick={fold}><ChevronDown size={phone ? 15 : 12} strokeWidth={2.2} /></button>}
    {bullet && guide > 0 && <span className="lg-guide" style={{ transform: `translate(${p.x}px, ${p.top + p.height}px)`, height: guide }} />}
  </>;
}, (a, b) => a.p.x === b.p.x && a.p.top === b.p.top && a.p.height === b.p.height && a.p.line === b.p.line && a.l.key === b.l.key && !!a.l.kids === !!b.l.kids && a.bullet === b.bullet && a.shut === b.shut && a.grip === b.grip && a.guide === b.guide && a.phone === b.phone);

function Copy({ c, l, top }: { c: Controller; l: Line; top: number }) {
  const [did, setDid] = useState(false);
  const copy = async () => {
    const raws = c.text.split("\n"), base = leadOf(raws[l.line]).length, out: string[] = l.code ? [String(l.code)] : [], L = c.page(c.view.state).lines;
    if (!l.one) for (let i = l.line + 1; i <= l.end; i++) { const x = L[i], raw = raws[i].slice(Math.min(base, leadOf(raws[i]).length)); if (x.fence === "body") out.push(raw); else if (x.fence === "close" && x.code) out.push(raw.trimEnd().slice(0, -(x.marks as number))); }
    try { await navigator.clipboard.writeText(out.join("\n")); setDid(true); setTimeout(() => setDid(false), 1400); } catch { c.props.onNote?.("Couldn't reach the clipboard"); }
  };
  return <button type="button" className={`lg-copy${did ? " did" : ""}`} style={{ transform: `translateY(${top}px)` }} title="Copy the code" onMouseDown={keepCaret} onClick={copy}>{did ? "Copied" : "Copy"}</button>;
}
function Answers({ c, s }: { c: Controller; s: Shot }) {
  return <div className="lg-ans">{s.spots.map((p) => {
    const row = s.page.rows[p.line], l = s.page.lines[p.line]; if (!row?.parts.length || !l || c.below(p.line, row)) return null;
    return <Answer key={p.line} c={c} row={row} sig={JSON.stringify(row)} line={p.line} title={l.title || l.name} top={p.top} phone={s.phone} open={s.tray === p.line} armed={c.isArmed} at={`${s.caret === p.line ? "caret " : ""}${c.hoverLine === p.line ? "hov" : ""}`} />;
  })}</div>;
}
/** What goes in the room under a line on a phone: a long answer, or what the line can do. */
function Slots({ c, s }: { c: Controller; s: Shot }) {
  useLayoutEffect(() => { c.view.requestMeasure(); }, [s.slots.size]);
  return <>{[...s.slots].map(([id, el]) => {
    const [kind, n] = id.split(":"), line = +n, row: Row | undefined = s.page.rows[line], l = s.page.lines[line]; if (!row || !l) return null;
    const x = { paddingLeft: Math.max(0, l.ind - s.pad) * s.col };
    return createPortal(kind === "answer" ? <div className={`lg-below ${row.cls}`} style={x}>{row.parts[0].k === "text" ? row.parts[0].text : null}</div> : <div style={x}><Tray c={c} row={row} line={line} canOpen={!!l.kids} /></div>, el, id);
  })}</>;
}
/** Under a line that's being swiped: a tick on the left, what else you can do on the right. */
function SwipeLayer({ c, s, w, close }: { c: Controller; s: Shot; w: Swipe; close(): void }) {
  const [plan, setPlan] = useState(false), p = s.spots.find((x) => x.line === w.line), l = s.page.lines[w.line], docId = c.docId; if (!p || !l) return null;
  const go = (f: () => void) => () => { close(); f(); }, step = l.type === "task", lists = c.core.state.settings.planFor;
  return <div className={`lg-swipe${w.past ? " past" : ""}${w.open ? " open" : ""}`} style={{ transform: `translateY(${p.top}px)`, height: p.height }}>
    {w.dx > 0 && <span className="sw-check" style={{ width: w.dx }}>✓</span>}
    {w.dx < 0 && <span className="sw-acts" style={{ width: SWIPE_W, transform: `translateX(${SWIPE_W + Math.max(-SWIPE_W, w.dx)}px)` }}>
      {plan ? lists.slice(0, 3).map((x, i) => <button type="button" key={x.name} onClick={go(() => c.run({ do: "planFor", docId, line: w.line, list: i }))}>{x.name}</button>) : <>
        {step && <button type="button" className="go" onClick={go(() => c.act({ k: "action", label: "Start", cmd: s.page.doc.kind === "plan" ? { do: "start", docId, line: w.line } : { do: "startStep", docId, key: l.key } }))}><Play size={13} fill="currentColor" aria-hidden />Start</button>}
        {lists.length > 0 && <button type="button" onClick={() => setPlan(true)}>Plan for</button>}
        <button type="button" onClick={go(() => c.zoom(l.key))}>Open</button></>}
    </span>}
  </div>;
}
function Heading({ c, s }: { c: Controller; s: Shot }) {
  const z = c.core.zoomTitle(s.page.doc), raw = s.page.doc.text.split("\n")[s.root!]?.trim() ?? "", [draft, setDraft] = useState<string | null>(null); if (!z) return null;
  // The heading is the zoomed line itself, so editing it edits the page. An empty name isn't written: the line would go.
  const write = (t: string) => {
    t = t.replace(/\s+/g, " "); setDraft(t); if (!t.trim() || t.trim() === raw) return;
    const l = c.view.state.doc.line(s.root! + 1), at = l.from + leadOf(l.text).length;
    c.view.dispatch({ changes: { from: at, to: l.to, insert: t.trim() }, annotations: structural.of(true) });
    const key = c.core.lines(c.doc)[s.root!]?.key; if (key && c.doc.zoom !== key) c.run({ do: "zoom", docId: c.docId, key });
  };
  return <header className="lg-zoom">
    <nav aria-label="Where this is">{z.crumbs.map((x, i) => <span key={i}>{i > 0 && <i aria-hidden>›</i>}<button type="button" onClick={() => c.zoom(x.key, s.root!)}>{x.title}</button></span>)}</nav>
    <div className="lg-head"><button type="button" className="lg-out" title="Up a level  ⇧⌘." aria-label="Up a level" onClick={() => zoomOut(c)}><ChevronLeft size={18} /></button>
      <textarea className="lg-title" rows={1} aria-label="Name of this part" spellCheck={false} value={draft ?? raw} onFocus={() => setDraft(raw)} onBlur={() => setDraft(null)} onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => { if (!e.nativeEvent.isComposing && (e.key === "Enter" || e.key === "ArrowDown" || e.key === "Escape")) { e.preventDefault(); e.stopPropagation(); const first = s.spots[0]; c.focus(first?.line, first ? leadOf(c.view.state.doc.line(first.line + 1).text).length : 0); } }} />
      <span className="lg-sum">{z.summary}</span></div>
  </header>;
}
function Filter({ c, tag, s }: { c: Controller; tag: string; s: Shot | null }) {
  const n = s?.page.lines.filter((l) => l.tags?.some((t) => t === tag || t.startsWith(tag + "/"))).length ?? 0, ink = c.ink(tag);
  return <div className="lg-filter" style={ink ? { ["--tag" as string]: ink } : undefined}><b>#{tag}</b><span>{n ? `${n} line${n === 1 ? "" : "s"}` : "Nothing here yet"}</span><button type="button" onMouseDown={keepCaret} onClick={() => c.props.onTag?.(null)}>Show everything</button></div>;
}
/** Where something hangs under the caret, kept inside the page. */
function under(c: Controller, pos: number, width: number) {
  const at = c.view.coordsAtPos(pos, 1), box = c.host.getBoundingClientRect(); if (!at) return null;
  return { left: Math.max(0, Math.min(at.left - box.left, box.width - width)), top: at.bottom - box.top + 5 };
}
function Suggest({ c }: { c: Controller }) {
  const s = c.suggest; if (!s) return null; const at = under(c, s.from, 280); if (!at) return null;
  return <div className="lg-ac" role="listbox" aria-label="Suggestions" style={at}>{s.items.map((x, i) => <div role="option" aria-selected={i === s.i} key={x.label} className={i === s.i ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); c.pick(i); }}><b style={x.color ? { color: `var(--tc-${x.color})` } : undefined}>{x.label}</b><span>{x.hint}</span></div>)}</div>;
}
/** The caret inside a link or tag offers to open it: there's no ⌘-click on a phone. */
function Chip({ c, s }: { c: Controller; s: Shot }) {
  const sel = c.view.state.selection.main; if (!s.focused || !sel.empty || c.suggest || c.view.composing) return null;
  const t = tokenAt(c, sel.head); if (!t || sel.head <= t.from || sel.head >= t.to) return null; const at = under(c, t.from, 180); if (!at) return null;
  let label = "Open link";
  if (t.kind === "tag") label = c.props.tag === t.value ? "Show everything" : `Show only #${t.value}`;
  else if (t.kind === "wiki") { const r = c.core.resolve(t.value, c.doc); if (!r) label = `New page “${t.value.split("›")[0].trim()}”`; else if ("docId" in r) { const d = c.core.doc(r.docId); label = `Open “${(r.line != null && d && c.core.lines(d)[r.line]?.title) || d?.name || t.value}”`; } }
  return <button type="button" className="lg-chip" style={at} onMouseDown={keepCaret} onClick={() => follow(c, t)}>{label}{!s.touch && <kbd>⌘-click</kbd>}</button>;
}
/** A screen reader reads the line as the caret reaches it; its answer follows. */
function Speak({ c, s }: { c: Controller; s: Shot }) {
  const [text, setText] = useState(""), now = s.caret >= 0 ? say(s.page.rows[s.caret], c.core.clock()?.text) : "";
  useEffect(() => { const t = setTimeout(() => setText(now), 250); return () => clearTimeout(t); }, [s.caret]);
  return <div className="lg-sr" role="status" aria-live="polite">{text}</div>;
}
