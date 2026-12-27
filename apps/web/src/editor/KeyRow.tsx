// The row of keys that sits on a phone's keyboard (docs/WEBAPP.md "Phone"): what a page needs and a phone's keyboard
// hides. It follows the keyboard exactly, by the visible part of the window, and its buttons never close the keyboard.
import { ArrowDown, ArrowUp, Check, IndentDecrease, IndentIncrease, Minus, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { numberOn, runCommand, type EditorCommand } from "./commands";
import type { Controller } from "./controller";

/** Is the phone's keyboard up? The window's visible height drops by a keyboard's worth from the tallest it has been. */
export function useKeyboard(focused: boolean, touch: boolean): boolean {
  const [up, setUp] = useState(false), tallest = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const vv = window.visualViewport; if (!vv) return;
    const look = () => { const t = tallest.current, h = vv.height * vv.scale; if (t.w !== innerWidth) tallest.current = { w: innerWidth, h }; else if (h > t.h) t.h = h; setUp(tallest.current.h - h > 120); };
    look(); vv.addEventListener("resize", look); return () => vv.removeEventListener("resize", look);
  }, []);
  // A narrow touch screen is a phone, and a phone writing always has its keyboard. A tablet may have a real one.
  return touch && focused && (up || Math.min(screen.width, innerWidth) < 700);
}

function Key({ c, does, label, children, repeat }: { c: Controller; does: EditorCommand | (() => void); label: string; children: ReactNode; repeat?: boolean }) {
  const t = useRef(0), held = useRef(false), go = () => { if (typeof does === "function") does(); else { runCommand(c, does); c.view.focus(); } };
  const stop = () => { clearTimeout(t.current); };
  useEffect(() => stop, []);
  const start = () => { if (!repeat) return; held.current = false; const again = () => { held.current = true; go(); t.current = window.setTimeout(again, 110); }; t.current = window.setTimeout(again, 420); };
  return <button type="button" className="kr-k" aria-label={label} onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); start(); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
    onClick={() => { if (held.current) { held.current = false; return; } go(); }}>{children}</button>;
}
export function KeyRow({ c }: { c: Controller }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const vv = window.visualViewport; let raf = 0;
    const place = () => { raf = 0; const e = el.current; if (!e) return; const bottom = vv ? vv.offsetTop + vv.height : innerHeight; e.style.transform = `translate(${vv?.offsetLeft ?? 0}px, ${Math.round(bottom - e.offsetHeight)}px)`; e.style.width = `${vv?.width ?? innerWidth}px`; };
    const soon = () => { if (!raf) raf = requestAnimationFrame(place); };
    place(); vv?.addEventListener("resize", place); vv?.addEventListener("scroll", place); addEventListener("scroll", soon, { passive: true }); addEventListener("resize", soon);
    const ro = new ResizeObserver(place); ro.observe(el.current!);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); vv?.removeEventListener("resize", place); vv?.removeEventListener("scroll", place); removeEventListener("scroll", soon); removeEventListener("resize", soon); };
  }, []);
  const n = numberOn(c, c.caretLine()), s = c.suggest;
  return createPortal(<div className="kr" ref={el} role="toolbar" aria-label="Writing">
    {s && <div className="kr-ac" role="listbox" aria-label="Suggestions">{s.items.map((x, i) => <button type="button" role="option" aria-selected={i === s.i} key={x.label} style={x.color ? { color: `var(--tc-${x.color})` } : undefined} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => c.pick(i)}>{x.label}</button>)}</div>}
    <div className="kr-row"><div className="kr-keys">
      <Key c={c} does="outdent" label="Outdent"><IndentDecrease size={19} /></Key>
      <Key c={c} does="indent" label="Indent"><IndentIncrease size={19} /></Key>
      <Key c={c} does="check" label="Check off"><Check size={19} /></Key>
      <span className="kr-num"><Key c={c} does="less" label="Less" repeat><Minus size={16} /></Key><b>{n ? `${n.value}${n.unit}` : "–"}</b><Key c={c} does="more" label="More" repeat><Plus size={16} /></Key></span>
      <Key c={c} does="dash" label="Dash, for a length">-</Key>
      <Key c={c} does="question" label="Question">?</Key>
      <Key c={c} does="tag" label="Tag">#</Key>
      <Key c={c} does="up" label="Move up" repeat><ArrowUp size={18} /></Key>
      <Key c={c} does="down" label="Move down" repeat><ArrowDown size={18} /></Key>
    </div><Key c={c} does={() => c.view.contentDOM.blur()} label="Done writing"><span className="kr-done">Done</span></Key></div>
  </div>, document.body);
}
