// The page you write on. <Ledger core doc /> puts CodeMirror in the middle and draws the rest around it: bands behind the
// running line, bullets and guides, the answers. See docs/WEBAPP.md and docs/OUTLINE.md.
import { subEnd, type Line, type Row } from "@dynadoro/core";
import { ChevronDown, GripVertical, Play } from "lucide-react";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LedgerProps, PeerPresence } from "../shell/ports";
import { resolvePeerLine } from "../platform/presence-line";
import { Answer, keepCaret, say, Tray } from "./Answers";
import { calm, Controller, emptyBranch, isTouch, type Props, type Shot, type Spot } from "./controller";
import { lineOp, openSub } from "./commands";
import { follow, gestures, SWIPE_W, type Swipe } from "./gestures";
import { KeyRow, useKeyboard } from "./KeyRow";
import { leadOf } from "./text";
import "./ledger.css";
import "../../../../web/dates/dates.css";

export function Ledger({ core, doc, ref, touch = isTouch(), ...rest }: LedgerProps) {
  const page = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), [c, setC] = useState<Controller | null>(null), [swipe, setSwipe] = useState<Swipe | null>(null), close = useRef(() => {}), props: Props = { ...rest, touch };
  useLayoutEffect(() => {
    const ctrl = new Controller(core, host.current!, doc.id, props), g = gestures(ctrl, page.current!, setSwipe), ro = new ResizeObserver(() => ctrl.resized()); ro.observe(host.current!); close.current = g.closeSwipe;
    setC(ctrl);
    return () => { ro.disconnect(); g.stop(); ctrl.destroy(); setC(null); };
    // One controller for the life of the page area; a new page is shown in the same one.
  }, [core]);
  useLayoutEffect(() => { c?.show(doc.id); c?.set(props); });
  useImperativeHandle(ref, () => ({
    focus: (w) => c?.focus(w), focusLine: (n, o) => c?.focusLine(n, o), reveal: (n, o) => c?.reveal(n, o), caretLine: () => c?.placedLine() ?? null, activeLine: () => (c ? (c.view.hasFocus ? c.caretLine() : (c.placedLine() ?? -1)) : -1), selectedText: () => c?.selectedText() ?? "",
    mark: () => c?.mark() ?? null, restore: (m) => c?.restore(m), sees: (n) => c?.sees(n) ?? false, hasFocus: () => !!c?.view.hasFocus, focusAsk: () => c?.focusAsk() ?? false, subline: (n) => { if (c) openSub(c, n); }, lineOp: (n, what) => (c ? lineOp(c, n, what) : undefined), again: () => c?.refresh(),
  }), [c]);
  useSyncExternalStore(c?.subscribe ?? nothing, c?.getTick ?? zero);
  const s = c?.shot ?? null, keys = useKeyboard(!!s?.focused, !!s?.touch);
  // Zooming feels like opening a page: a short slide in the direction you went.
  const zoom = useRef<string | null>(doc.zoom), zoomed = c?.docId === doc.id ? (core.doc(doc.id)?.zoom ?? null) : null;
  useLayoutEffect(() => {
    const was = zoom.current; zoom.current = zoomed; if (was === zoomed || calm() || !page.current) return;
    page.current.animate([{ opacity: 0, transform: `translateX(${zoomed && (!was || zoomed.startsWith(was)) ? 10 : -10}px)` }, {}], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [zoomed]);
  useLayoutEffect(() => { c?.paintClock(); c?.reachAsk(); });
  return <div className={`lg${s?.phone ? " phone" : ""}${s?.touch ? " touch" : ""}${s?.outlined ? " outlined" : ""}${rest.focusMode ? " focusing" : ""}${keys ? " writing" : ""}`}>
    <div ref={page} className="lg-page" onContextMenu={(e) => {
      const b = (e.target as Element).closest<HTMLElement>("[data-grip], [data-fold]"); if (!b || touch || !rest.onLineMenu) return;
      e.preventDefault(); rest.onLineMenu(+(b.dataset.grip ?? b.dataset.fold!), new DOMRect(e.clientX, e.clientY, 0, 0));
    }}>
      <div className="lg-under" aria-hidden>{s && c && <Bands s={s} />}{s && rest.peers && rest.peers.length > 0 && <PresenceBands s={s} peers={rest.peers} />}</div>
      <div className="lg-lines" aria-hidden>{s && <Guides s={s} />}</div>
      <div ref={host} className="lg-ed" />
      {c && s && <div className="lg-over"><Gutter c={c} s={s} hover={c.hoverLine} swiped={swipe?.line ?? -1} /><Answers c={c} s={s} />{rest.peers && rest.peers.length > 0 && <PresenceTags s={s} peers={rest.peers} />}{swipe && <SwipeLayer c={c} s={s} w={swipe} close={() => close.current()} />}{!keys && <Suggest c={c} at={s.hang} />}<Chip c={c} s={s} /></div>}
      {c && s?.empty && <button type="button" className="lg-first" onClick={() => c.focus()}>{emptyBranch(doc.kind)}</button>}
    </div>
    {c && s && <Slots c={c} s={s} />}
    {c && s && <Speak c={c} s={s} />}
    {c && keys && <KeyRow c={c} />}
  </div>;
}
const nothing = () => () => {}, zero = () => 0;

/** Group active remote peers by their resolved line index in the current document. */
function peersByLine(s: Shot, peers: PeerPresence[]): Map<number, PeerPresence[]> {
  const map = new Map<number, PeerPresence[]>();
  const text = s.page.doc.text;
  for (const peer of peers) {
    const line = resolvePeerLine(text, peer.line, peer.words);
    if (line < 0) continue;
    const list = map.get(line);
    if (list) list.push(peer);
    else map.set(line, [peer]);
  }
  return map;
}
function PresenceBands({ s, peers }: { s: Shot; peers: PeerPresence[] }) {
  const byLine = peersByLine(s, peers);
  if (!byLine.size) return null;
  return <>{s.spots.map((p) => {
    const here = byLine.get(p.line);
    if (!here?.length) return null;
    const color = here[0]!.color;
    return <div key={`pb-${p.line}`} data-presence-line={p.line} className="lg-pres-band" style={{ transform: `translateY(${p.top}px)`, height: p.height, "--pres-c": color } as React.CSSProperties} />;
  })}</>;
}
function PresenceTags({ s, peers }: { s: Shot; peers: PeerPresence[] }) {
  const byLine = peersByLine(s, peers);
  if (!byLine.size) return null;
  return <>{s.spots.map((p) => {
    const here = byLine.get(p.line);
    if (!here?.length) return null;
    return <div key={`pt-${p.line}`} data-presence-mark={p.line} className="lg-pres-tags" style={{ transform: `translate(${Math.max(0, p.x)}px, ${p.top}px)` }}>
      {here.map((peer) => <span key={peer.clientId} className="lg-pres-tag" style={{ background: peer.color }}>{peer.name || "Guest"}</span>)}
    </div>;
  })}</>;
}

/** The running line's band (its fill is moved by `Controller.paintClock`), a glow on a line you arrived at, code panels. */
function Bands({ s }: { s: Shot }) {
  return <>{s.spots.map((p) => {
    const row = s.page.rows[p.line], l = s.page.lines[p.line], at = { transform: `translateY(${p.top}px)`, height: p.height };
    if (l?.type === "code" && l.fence === "open") return <div key={p.line} className="lg-codebg" style={{ transform: `translate(${p.x}px, ${p.top}px)`, height: s.bottomOf(Math.min(l.end, s.page.lines.length - 1)) - p.top, width: `calc(100% - ${p.x + 6}px)` }} />;
    if (s.flash.has(p.line)) return <div key={`f${p.line}`} className="band glow" style={at} />;
    return row?.band ? <div key={p.line} className={`band ${row.band}${/paused/.test(row.cls) ? " paused" : ""}`} style={at}>{row.band.startsWith("now") && <i data-fill />}</div> : null;
  })}</>;
}
function Gutter({ c, s, hover, swiped }: { c: Controller; s: Shot; hover: number; swiped: number }) {
  const { lines: L, doc } = s.page;
  return <div className="lg-gut">{s.spots.map((p) => {
    const l = L[p.line]; if (!l || l.type === "blank" || l.type === "sub") return null;
    if (l.type === "code") return l.fence === "open" ? <Copy key={p.line} c={c} l={l} top={p.top} /> : null;
    const bullet = bulleted(s, l), shut = !!l.kids && (!!doc.folded[l.key] || !firstKid(s, l));
    return <Mark key={p.line} c={c} p={p} l={l} bullet={bullet} shut={shut} grip={hover === p.line && !s.touch} phone={s.phone} wide={s.phone && !!s.page.rows[p.line] && c.wide(s.page.rows[p.line]!)} away={swiped === p.line} />;
  })}</div>;
}
/** Inside an opened line, a phone marks the first level too: there's no pointer or key to open those lines with. */
const bulleted = (s: Shot, l: Line) => s.outlined && !((l.parent < 0 || l.parent === s.root) && (l.type === "q" || (!l.kids && !(s.phone && l.parent >= 0))));
/** A thin line down from each open parent, behind the text. */
function Guides({ s }: { s: Shot }) {
  return <>{s.spots.map((p) => {
    const l = s.page.lines[p.line]; if (!l?.kids || l.type === "blank" || l.type === "code" || !bulleted(s, l) || s.page.doc.folded[l.key] || !firstKid(s, l)) return null;
    const top = s.bottomOf(subEnd(s.page.lines, p.line)); return <span key={p.line} className="lg-guide" style={{ transform: `translate(${p.x}px, ${top}px)`, height: s.bottomOf(lastKid(s, l)) - top }} />;
  })}</>;
}
const firstKid = (s: Shot, l: Line) => { for (let i = subEnd(s.page.lines, l.line) + 1; i <= l.end; i++) if (!s.hidden(i)) return true; return false; };
const lastKid = (s: Shot, l: Line) => { for (let i = l.end; i > l.line; i--) if (!s.hidden(i)) return i; return l.line; };
interface MarkProps { c: Controller; p: Spot; l: Line; bullet: boolean; shut: boolean; grip: boolean; phone: boolean; wide: boolean; away: boolean }
const Mark = memo(function Mark({ c, p, l, bullet, shut, grip, phone, wide, away }: MarkProps) {
  if (!bullet && !grip) return null;
  const at = { transform: `translate(${p.x}px, ${p.top}px)` }, fold = () => c.run({ do: "fold", docId: c.docId, key: l.key }), kids = !!l.kids, name = l.title || "this line";
  // The bullet opens the line, everywhere. A phone has no room for two marks before the words, so there the chevron that
  // folds is on the right, beside the answer (`ln-kids` keeps the words clear of it).
  return <>
    {bullet && <button type="button" data-grip={p.line} tabIndex={-1} className={`lg-bul${kids ? " par" : ""}${shut ? " shut" : ""}${grip ? " grip" : ""}`} style={at} title="Zoom in  ⌘.  ·  Drag to move" aria-label={`Open ${name}`} onMouseDown={keepCaret} onClick={(e) => { if (e.altKey && kids) fold(); else c.zoom(l.key); }}>{grip ? <GripVertical size={13} /> : <i />}</button>}
    {!bullet && grip && <button type="button" data-grip={p.line} tabIndex={-1} className="lg-bul grip" style={at} title="Drag to move" aria-label={`Move ${name}`} onMouseDown={keepCaret}><GripVertical size={13} /></button>}
    {bullet && kids && <button type="button" data-fold={p.line} className={`lg-fold${shut ? " shut" : ""}${grip ? " hov" : ""}${wide ? " wide" : ""}${away ? " away" : ""}`} style={phone ? { transform: `translateY(${p.top}px)` } : at} title={shut ? "Unfold" : "Fold"} aria-label={`${shut ? "Unfold" : "Fold"} ${name}`} aria-expanded={!shut} onMouseDown={keepCaret} onClick={fold}><ChevronDown size={phone ? 15 : 12} strokeWidth={2.2} /></button>}
  </>;
}, (a, b) => a.p.x === b.p.x && a.p.top === b.p.top && a.p.height === b.p.height && a.p.line === b.p.line && a.l.key === b.l.key && !!a.l.kids === !!b.l.kids && a.bullet === b.bullet && a.shut === b.shut && a.grip === b.grip && a.phone === b.phone && a.wide === b.wide && a.away === b.away);

function Copy({ c, l, top }: { c: Controller; l: Line; top: number }) {
  const [did, setDid] = useState(false);
  const copy = async () => {
    const raws = c.text.split("\n"), base = leadOf(raws[l.line]).length, out: string[] = l.code ? [String(l.code)] : [], L = c.page(c.view.state).lines;
    if (!l.one) for (let i = l.line + 1; i <= l.end; i++) { const x = L[i], raw = raws[i].slice(Math.min(base, leadOf(raws[i]).length)); if (x.fence === "body") out.push(raw); else if (x.fence === "close" && x.code) out.push(raw.trimEnd().slice(0, -(x.marks as number))); }
    try { await navigator.clipboard.writeText(out.join("\n")); setDid(true); setTimeout(() => setDid(false), 1400); } catch { setDid(false); }
  };
  return <button type="button" className={`lg-copy${did ? " did" : ""}`} style={{ transform: `translateY(${top}px)` }} title="Copy the code" onMouseDown={keepCaret} onClick={copy}>{did ? "Copied" : "Copy"}</button>;
}
function Answers({ c, s }: { c: Controller; s: Shot }) {
  return <div className="lg-ans">{s.spots.map((p) => {
    const row = s.page.rows[p.line], l = s.page.lines[p.line]; if (!row?.parts.length || !l || c.below(p.line, row)) return null;
    return <Answer key={p.line} c={c} row={row} sig={JSON.stringify(row) + s.touch} line={p.line} title={l.title || l.name} top={p.top} phone={s.phone} open={s.tray === p.line} at={`${s.caret === p.line ? "caret " : ""}${c.hoverLine === p.line ? "hov" : ""}`} />;
  })}</div>;
}
/** What goes in the room under a line: a long answer, or what the line can do. */
function Slots({ c, s }: { c: Controller; s: Shot }) {
  useLayoutEffect(() => { c.view.requestMeasure(); }, [s.slots.size]);
  return <>{[...s.slots].map(([id, el]) => {
    const [kind, n] = id.split(":"), line = +n, row: Row | undefined = s.page.rows[line], l = s.page.lines[line]; if (!row || !l) return null;
    const x = { paddingLeft: Math.max(0, l.ind - s.pad) * s.col };
    return createPortal(kind === "answer" ? <div className={`lg-below ${row.cls}`} style={x}>{row.parts[0].k === "text" ? row.parts[0].text : null}</div> : <Tray c={c} row={row} l={l} />, el, id);
  })}</>;
}
/** Under a line that's being swiped: a tick on the left, what else you can do on the right. */
function SwipeLayer({ c, s, w, close }: { c: Controller; s: Shot; w: Swipe; close(): void }) {
  const p = s.spots.find((x) => x.line === w.line), l = s.page.lines[w.line], docId = c.docId; if (!p || !l) return null;
  const go = (f: () => void) => () => { close(); f(); }, step = l.type === "task" && !l.done, lists = c.core.lists(docId, w.line);
  return <div className={`lg-swipe${w.past ? " past" : ""}${w.open ? " open" : ""}`} style={{ transform: `translateY(${p.top}px)`, height: p.height }}>
    {w.dx > 0 && <span className="sw-check" style={{ width: w.dx }}>✓</span>}
    {w.dx < 0 && <span className="sw-acts" style={{ width: SWIPE_W, transform: `translateX(${SWIPE_W + Math.max(-SWIPE_W, w.dx)}px)` }}>
      {step && <button type="button" className="go" onClick={go(() => c.act({ k: "action", label: "Start", cmd: s.page.doc.kind === "plan" ? { do: "start", docId, line: w.line } : { do: "startStep", docId, key: l.key } }))}><Play size={13} fill="currentColor" aria-hidden />Start</button>}
      {lists.length > 0 && <button type="button" onClick={(e) => { const at = e.currentTarget.getBoundingClientRect(); close(); c.props.onPlanFor(w.line, at); }}>Plan for</button>}
      <button type="button" onClick={go(() => c.zoom(l.key))}>Open</button>
    </span>}
  </div>;
}
function Suggest({ c, at }: { c: Controller; at: Shot["hang"] }) {
  const s = c.suggest; if (!s || !at || at.token) return null;
  return <div className="lg-ac" role="listbox" aria-label="Suggestions" style={{ left: at.left, top: at.top }}>{s.items.map((x, i) => <div role="option" aria-selected={i === s.i} key={x.label} className={i === s.i ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); c.pick(i); }}><b style={x.color ? { color: `var(--tc-${x.color})` } : undefined}>{x.dot && <i className="lg-ac-dot" style={{ background: x.dot }} aria-hidden />}{x.label}</b><span>{x.hint}</span></div>)}</div>;
}
/** The caret inside a link or tag offers to open it: there's no ⌘-click on a phone. */
function Chip({ c, s }: { c: Controller; s: Shot }) {
  const at = s.hang, t = at?.token; if (!at || !t || c.suggest) return null;
  let label = "Open link";
  if (t.kind === "tag") { if (c.props.tag === t.value) return null; label = `Show only #${t.value}`; }
  else if (t.kind === "wiki") { const r = c.core.resolve(t.value, c.doc); if (!r) label = `New page “${t.value.split("›")[0].trim()}”`; else if ("docId" in r) { const d = c.core.doc(r.docId); label = `Open “${(r.line != null && d && c.core.lines(d)[r.line]?.title) || d?.name || t.value}”`; } }
  return <button type="button" className="lg-chip" style={{ left: at.left, top: at.top }} onMouseDown={keepCaret} onClick={() => follow(c, t)}>{label}{!s.touch && <kbd>⌘-click</kbd>}</button>;
}
/** A screen reader reads the line as the caret reaches it; its answer follows. */
function Speak({ c, s }: { c: Controller; s: Shot }) {
  const [text, setText] = useState(""), now = s.caret >= 0 ? say(s.page.rows[s.caret], c.core.clock()?.text) : "";
  useEffect(() => { const t = setTimeout(() => setText(now), 250); return () => clearTimeout(t); }, [s.caret]);
  return <div className="lg-sr" role="status" aria-live="polite">{text}</div>;
}
