// The right-hand column: what each line answers, drawn part by part from `core.rows()` (docs/WEBAPP.md).
import type { ActionPart, Line, Row, RowPart } from "@dynadoro/core";
import { Check, Pause, Play, Plus, RotateCcw, SkipForward } from "lucide-react";
import { memo, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Controller } from "./controller";

const ICONS = { play: Play, pause: Pause, skip: SkipForward, restart: RotateCcw, check: Check };
const TONE: Record<string, string> = { time: "a-t", dur: "a-d", over: "a-over", early: "a-early", ok: "a-ok", due: "a-d a-due", wait: "a-wait", muted: "a-t", question: "a-q", hint: "a-q a-hint" };
/** Pressing a button in the answers must not take the caret out of the page. */
export const keepCaret = (e: MouseEvent) => e.preventDefault();
const Icon = ({ of, size = 12 }: { of: ActionPart["icon"]; size?: number }) => { if (!of) return null; const I = ICONS[of]; return <I size={size} strokeWidth={2.2} fill={of === "play" || of === "pause" ? "currentColor" : "none"} aria-hidden />; };
export const labelOf = (a: ActionPart) => (a.title ?? a.label).replace(/ {2}.*/, "").trim() || a.label;

export function Action({ c, a, cls = "", big = false, bare = false }: { c: Controller; a: ActionPart; cls?: string; big?: boolean; bare?: boolean }) {
  const icon = bare && a.icon;
  return <button type="button" className={`${cls}${a.rest ? " b" : ""}${a.primary ? " main" : ""}`} title={a.title} aria-label={icon ? labelOf(a) : undefined} onMouseDown={keepCaret} onClick={() => c.act(a)}>
    <Icon of={a.icon} size={big ? 17 : 12} />{icon ? null : <span>{a.label}</span>}
  </button>;
}
function Dots({ c, p, big }: { c: Controller; p: Extract<RowPart, { k: "dots" }>; big?: boolean }) {
  const { key } = p, docId = c.docId;
  return <span className={`a-dots${big ? " big" : ""}`} title={p.title}>
    {p.dots.map((d, i) => key != null
      ? <button type="button" key={i} className={`dot ${d}`} aria-label={`Pomodoro ${i + 1}${d === "on" || d === "over" ? ", done" : ""}`} aria-pressed={d === "on" || d === "over"} onMouseDown={keepCaret} onClick={() => c.run({ do: "logPomodoro", docId, key, index: i })}><i /></button>
      : <span key={i} className={`dot pl ${d}`}><i /></span>)}
    {p.add && key != null && <button type="button" className="dot add" title="Plan one more pomodoro" aria-label="Plan one more pomodoro" onMouseDown={keepCaret} onClick={() => c.run({ do: "planOneMore", docId, key })}><i><Plus size={big ? 12 : 8} strokeWidth={2.6} aria-hidden /></i></button>}
  </span>;
}
const toggle = (paused: boolean): ActionPart => ({ k: "action", cmd: { do: "toggle" }, label: paused ? "Resume" : "Pause", icon: paused ? "play" : "pause", title: paused ? "Resume" : "Pause" });
const others = (a: ActionPart[]) => a.filter((x) => x.cmd.do !== "toggle");

type AskPart = Extract<RowPart, { k: "ask" }>;
/** With an answer focused (⌘T): Y done, + not yet, Esc later, arrows between them, Enter for the one you're on. */
const askKeys = (c: Controller, p: AskPart, line: number) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const bs = [...e.currentTarget.querySelectorAll<HTMLElement>(".ask-b")], i = bs.indexOf(document.activeElement as HTMLElement), k = e.key.toLowerCase(); if (i < 0) return;
  const how = k === "y" || k === "d" ? "done" : k === "+" || k === "=" || k === "m" ? "more" : k === "escape" || k === "l" ? "later" : null;
  if (k === "arrowleft" || k === "arrowright") bs[(i + (k === "arrowleft" ? -1 : 1) + bs.length) % bs.length]?.focus();
  else if (how || k === "enter" || k === " ") {
    const a = how ? p.actions.find((x) => x.cmd.do === "answer" && x.cmd.with === how) : p.actions[i];
    if (a) c.answer(a.cmd, line); else if (how === "later") c.focusLine(line); else return;
  } else return;
  e.preventDefault(); e.stopPropagation();
};
function Ask({ c, p, line }: { c: Controller; p: AskPart; line: number }) {
  return <span className={`aq${p.open ? " open" : ""}`} title={p.title} data-ask={line} onKeyDown={askKeys(c, p, line)}>
    <span className="aq-q">{p.label}</span>
    <span className="aq-acts"><span className="aq-in">{p.actions.map((a) => <Action key={a.label} c={c} a={a} cls={`ask-b aq-b aq-${a.cmd.do === "answer" ? a.cmd.with : "more"}`} />)}</span></span>
  </span>;
}
function Clock({ c, p }: { c: Controller; p: Extract<RowPart, { k: "clock" }> }) {
  return <button type="button" className={`a-live${p.rest ? " b" : ""}`} title={p.title} aria-label={labelOf({ k: "action", cmd: { do: "focusMode" }, label: "Focus mode", title: p.title })} onMouseDown={keepCaret} onClick={() => c.run({ do: "focusMode" })}>
    {p.prefix}<span data-clock>{c.core.clock()?.text}</span>{p.suffix}
  </button>;
}
const LayOut = ({ c, at, cls }: { c: Controller; at: { docId: string; line: number }; cls: string }) => <button type="button" className={cls} title="Put each step on a day with room, before the deadline" onMouseDown={keepCaret} onClick={() => c.props.dates?.lay(at.docId, at.line)}>Lay it out</button>;
function Part({ c, p, line }: { c: Controller; p: RowPart; line: number }): ReactNode {
  switch (p.k) {
    case "text": return <span className={`${TONE[p.tone]}${p.rest ? " b" : ""}`} title={p.title}>{p.text}</span>;
    case "dots": return <Dots c={c} p={p} />;
    case "bar": return <span className="a-bar"><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, p.frac))})` }} /></span>;
    case "clock": return <Clock c={c} p={p} />;
    case "ask": return <Ask c={c} p={p} line={line} />;
    case "goto": return <button type="button" className="a-goto" title={p.title} aria-label={p.title} onMouseDown={keepCaret} onClick={() => c.goTo(p)}>{p.text}</button>;
    case "controls": return <span className={`rc${p.paused ? " paused" : ""}${p.lastMinute ? " last" : ""}`}>
      <span className="rc-acts"><span className="rc-in">{others(p.actions).map((a) => <Action key={a.cmd.do} c={c} a={a} bare cls={`rc-b${a.icon ? "" : " rc-t"} rc-${a.cmd.do}`} />)}</span></span>
      <Action c={c} a={toggle(p.paused)} bare cls="rc-b rc-main" />
    </span>;
    case "laid": return <span className="a-laid">{p.text}</span>;
    case "verdict": return <><span className={`a-due-say ${p.tone}`}>{p.text}</span>{p.lay && !c.touch && <LayOut c={c} at={p.lay} cls="dd-pill" />}</>;
    case "action": {
      const starts = p.cmd.do === "start" || p.cmd.do === "startStep";
      if (p.primary) return <Action c={c} a={p} cls="a-go" />;
      if (starts && p.icon) return <Action c={c} a={p} cls="a-play" bare />;
      if (p.cmd.do === "split") return <Action c={c} a={p} cls={p.cmd.atEnd ? "a-gap" : "a-split"} />;
      return <Action c={c} a={p} cls="rc-b rc-t" />;
    }
  }
}
/** A line's answer in words, for a screen reader. */
export function say(row: Row | undefined, clock?: string): string {
  if (!row) return "";
  return row.parts.map((p) => {
    if (p.k === "text") return p.text === "✓" ? "done" : p.text.replace(/✓/g, "done");
    if (p.k === "dots") return `${p.dots.filter((d) => d === "on" || d === "over").length} of ${p.dots.filter((d) => d !== "over").length} pomodoros`;
    if (p.k === "clock") return `${p.prefix ?? ""}${clock ?? ""}${p.suffix ?? ""}, running`;
    if (p.k === "ask") return p.label;
    if (p.k === "goto") return `planned ${p.text}`;
    if (p.k === "verdict") return p.text;
    if (p.k === "laid") return `could be ${p.text}`;
    return "";
  }).filter(Boolean).join(", ");
}

interface AnsProps { c: Controller; row: Row; sig: string; line: number; title: string; top: number; at: string; phone: boolean; open: boolean }
const same = (a: AnsProps, b: AnsProps) => a.sig === b.sig && a.line === b.line && a.title === b.title && a.top === b.top && a.at === b.at && a.phone === b.phone && a.open === b.open;
export const Answer = memo(function Answer({ c, row, line, title, top, at, phone, open }: AnsProps) {
  return <div className={`ans ${row.cls} ${at}`} style={{ transform: `translateY(${top}px)` }} role="group" aria-label={`${title}: ${say(row)}`} data-line={line}>
    {phone ? <Small c={c} row={row} line={line} open={open} /> : c.touch ? <Wide c={c} row={row} line={line} open={open} /> : row.parts.map((p, i) => <Part key={i} c={c} p={p} line={line} />)}
  </div>;
}, same);

const extras = (row: Row) => row.parts.some((p) => p.k === "action" || p.k === "ask" || (p.k === "dots" && p.key != null) || p.k === "controls" || p.k === "goto" || (p.k === "verdict" && !!p.lay));
interface Taps { c: Controller; row: Row; line: number; open: boolean }
/** The part of an answer that opens what the line can do, under it. */
const Opens = ({ c, row, line, open, cls, children }: Taps & { cls: string; children: ReactNode }) => <button type="button" className={cls} aria-expanded={open} aria-label={`${say(row, c.core.clock()?.text)}. What this line can do`} onMouseDown={keepCaret} onClick={() => c.toggleTray(line)}>{children}</button>;
/** A finger on a wide screen: the count (and its "done?") opens the tray. A line the timer is on has it open already. */
function Wide(t: Taps) {
  const { c, row, line } = t, ps = row.parts, draw = (p: RowPart, i: number) => p.k === "ask" ? <span key={i} className="aq"><span className="aq-q">{p.label}</span></span> : <Part key={i} c={c} p={p} line={line} />;
  if (row.band) return ps.map((p, i) => (p.k === "text" || p.k === "clock" || p.k === "bar" || p.k === "ask") && draw(p, i));
  if (!ps.some((p) => p.k === "ask" || (p.k === "dots" && p.key != null) || (p.k === "verdict" && p.lay))) return ps.map(draw);
  let n = ps.length; while (n && /^(text|ask|verdict|bar)$/.test(ps[n - 1]!.k)) n--;
  return <>{ps.slice(0, n).map(draw)}<Opens {...t} cls="a-more">{ps.slice(n).map(draw)}</Opens></>;
}
/** On a phone the answer is the length, with the start time under it. A tap opens what the line can do. */
function Small({ c, row, line, open }: Taps) {
  const top: ReactNode[] = [], under: ReactNode[] = [];
  row.parts.forEach((p, i) => {
    if (p.k === "text") (p.tone === "time" || p.tone === "over" || p.tone === "early" || p.tone === "wait" || p.tone === "muted" ? under : top).push(<Part key={i} c={c} p={p} line={line} />);
    else if (p.k === "clock") { top.push(<span key={i} className={`a-live${p.rest ? " b" : ""}`}><span data-clock>{c.core.clock()?.text}</span></span>); const what = `${p.prefix ?? ""}${p.suffix ?? ""}`.trim(); if (what && what !== "left") under.push(<span key={`${i}w`} className={p.rest ? "a-ok" : "a-t"}>{what}</span>); }
    else if (p.k === "ask") top.unshift(<span key={i} className="aq"><span className="aq-q">{p.label}</span></span>);
    else if (p.k === "bar") under.push(<Part key={i} c={c} p={p} line={line} />);
    else if (p.k === "verdict" || p.k === "laid") under.push(<Part key={i} c={c} p={p} line={line} />);
    else if (p.k === "goto") under.push(<span key={i} className="a-t">{p.text}</span>);
    else if (p.k === "action" && p.primary && !row.band) top.push(<span key={i} className={`a-go small${p.rest ? " b" : ""}`}><Icon of="play" size={10} /></span>);
  });
  const body = <><span className="s-top">{top}</span>{under.length > 0 && <span className="s-under">{under}</span>}</>;
  return extras(row) ? <Opens c={c} row={row} line={line} open={open} cls="s-tap">{body}</Opens> : <span className="s-tap">{body}</span>;
}
/** What a line can do, opened under it: its dots at a size you can hit, and its buttons. One is the obvious next thing and
 *  has its name; the rest are their marks, so a running line's all fit on one row. */
export function Tray({ c, row, l }: { c: Controller; row: Row; l: Line }) {
  const ctl = row.parts.some((p) => p.k === "controls"), acts: ReactNode[] = [], dots: ReactNode[] = [], ask = row.parts.find((p): p is AskPart => p.k === "ask"), add = (a: ActionPart, k: string, cls = "") => acts.push(<Action key={k} c={c} a={a} big bare={!a.primary && !!a.icon} cls={`t-b${a.cmd.do === "toggle" && ctl ? " t-pause" : ""}${cls}`} />), live = !!row.band || !!ask;
  row.parts.forEach((p, i) => {
    if (p.k === "dots" && p.key != null) dots.push(<Dots key={i} c={c} p={p} big />);
    else if (p.k === "controls") { add({ ...toggle(p.paused), primary: true }, "t"); [...others(p.actions)].sort((a, b) => +(a.cmd.do === "end") - +(b.cmd.do === "end")).forEach((a, j) => add(a, `${i}.${j}`)); /* End goes last, away from Pause */ }
    else if (p.k === "ask") p.actions.forEach((a, j) => add({ ...a, primary: j === 0 }, `${i}.${j}`, " ask-b"));
    else if (p.k === "goto") acts.push(<button type="button" key={i} className="t-b" onMouseDown={keepCaret} onClick={() => c.goTo(p)}>{p.title?.split(". ").pop() ?? p.text}</button>);
    else if (p.k === "verdict") { if (p.lay) acts.push(<LayOut key={i} c={c} at={p.lay} cls="t-b" />); }
    else if (p.k === "action") { const starts = p.cmd.do === "start" || p.cmd.do === "startStep"; add({ ...p, primary: starts || p.primary, label: starts && !p.primary ? "Start" : p.cmd.do === "split" ? (p.cmd.atEnd ? "Add a step" : "Split") : p.label }, String(i)); }
  });
  return <div className={`tray${ctl ? " live" : ""}`} data-ask={ask ? l.line : undefined} onKeyDown={ask && askKeys(c, ask, l.line)}>{dots}{acts}
    {!live && c.core.lists(c.docId, l.line).length > 0 && <button type="button" className="t-b" onMouseDown={keepCaret} onClick={(e) => c.props.onPlanFor(l.line, e.currentTarget.getBoundingClientRect())}>Plan for</button>}
    {!live && !!l.kids && <button type="button" className="t-b" onMouseDown={keepCaret} onClick={() => c.zoom(l.key)}>Open</button>}</div>;
}
