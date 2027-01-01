// Picking a line up and putting it somewhere else (docs/PRODUCT.md "Drag to move"): with its grip on a desk, with a long
// press on a phone. The page stays still; a copy follows the pointer and a line shows the gap and the depth it lands at.
import { itemOf, subEnd } from "@dynadoro/core";
import { setMoving } from "./decorate";
import { calm, type Controller } from "./controller";
import { selectedLines } from "./commands";
import { dropDepths } from "./text";

export interface Lift { move(x: number, y: number): void; drop(): void; cancel(): void }
const scrollerOf = (el: HTMLElement) => {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  return document.scrollingElement as HTMLElement;
};
export function lift(c: Controller, line: number, x0: number, y0: number, finger: boolean): Lift | null {
  const shot = c.shot, over = c.host.parentElement!.querySelector<HTMLElement>(".lg-over"), { view } = c; if (!shot || !over || view.composing) return null;
  const { lines: L, doc } = c.page(view.state), sel = view.hasFocus ? [...new Set(selectedLines(view.state).map((n) => itemOf(L, n)))].filter((n) => n !== c.root) : [], many = sel.length > 1 && sel.includes(line);
  const tops = (many ? sel : [line]).filter((f, i, a) => L[f] && L[f].type !== "blank" && !a.some((g) => g < f && f <= L[g].end)); if (!tops.length) return null;
  const moved = tops.map((f): [number, number] => [f, L[f].end]), first = tops[0], last = Math.max(...moved.map((m) => m[1])), text = c.text;
  const isMoved = (n: number) => moved.some(([a, b]) => n >= a && n <= b), seen = L.map((l) => l.line).filter((n) => !shot.hidden(n)), mine = seen.filter(isMoved);
  // An item and its sublines are one thing to drop beside.
  const shown = seen.filter((n) => L[n].type !== "sub");
  const spot = (n: number) => { const b = shot.bottomOf(n), s = c.shot!.spots.find((p) => p.line === n); return s ? { top: s.top, bottom: subEnd(L, n) > n ? shot.bottomOf(subEnd(L, n)) : s.top + s.height, x: s.x } : { top: b, bottom: b, x: 0 }; };
  const ghost = document.createElement("div"); ghost.className = "lg-ghost"; ghost.setAttribute("aria-hidden", "true");
  for (const n of mine.slice(0, 8)) { const at = view.domAtPos(view.state.doc.line(n + 1).from).node, el = (at.nodeType === 3 ? at.parentElement! : (at as HTMLElement)).closest(".cm-line"); if (el) ghost.append(el.cloneNode(true)); }
  if (mine.length > 8) { const more = document.createElement("div"); more.className = "lg-ghost-more"; more.textContent = `and ${mine.length - 8} more lines`; ghost.append(more); }
  const mark = document.createElement("div"); mark.className = "lg-drop"; mark.setAttribute("aria-hidden", "true"); over.append(mark, ghost);
  const start = spot(first), box = () => over.getBoundingClientRect(), dx = x0 - box().left, hang = finger ? -(start.bottom - start.top) - 28 : Math.round((start.bottom - start.top) * 0.3), scroller = scrollerOf(c.host);
  ghost.style.top = `${start.top}px`; document.body.classList.add("lg-dragging");
  view.dispatch({ effects: setMoving.of({ lines: [first, last], cls: "ln-lift" }) });
  requestAnimationFrame(() => ghost.classList.add("up"));
  let x = x0, y = y0, raf = 0, target: { at: number; depth: number } | null = null, over_ = false;

  const track = () => {
    if (c.text !== text) return end(true);
    const b = box(), py = y - b.top, rest = shown.filter((n) => !isMoved(n));
    ghost.style.transform = `translate(${Math.round(x - b.left - dx)}px, ${Math.round(py + hang - start.top)}px)`;
    let above = -1, below = -1;
    for (const n of rest) { const s = spot(n); if (py > (s.top + s.bottom) / 2) above = n; else { below = n; break; } }
    // The gaps around where it already is are one place.
    const next = shown.find((n) => n > last), prev = [...shown].reverse().find((n) => n < first);
    const home = above === (prev ?? -1) && below === (next ?? -1), at = home ? first : below >= 0 ? below : (shot.root != null ? L[shot.root].end : L.length - 1) + 1;
    let up = above; while (up >= 0 && (L[up].type === "blank" || shot.hidden(up) || isMoved(up))) up--;
    if (up < 0 && shot.root != null) up = shot.root;
    const depths = dropDepths(L, moved, at, up, shot.root != null ? L[shot.root].depth + 1 : 0);
    if (!depths.length) { target = null; mark.classList.remove("on"); return; }
    const want = x - b.left - dx + start.x, xOf = (ind: number) => Math.max(0, ind - shot.pad) * shot.col, pick = depths.reduce((m, d) => (Math.abs(xOf(d.ind) - want) < Math.abs(xOf(m.ind) - want) ? d : m));
    target = home && pick.depth === L[first].depth && !many ? null : { at, depth: pick.depth };
    const left = Math.round(xOf(pick.ind)), top = above >= 0 && !home ? spot(above).bottom : home ? start.top : below >= 0 ? spot(below).top : 0;
    mark.classList.add("on"); mark.classList.toggle("same", !target); mark.style.transform = `translate(${left}px, ${top}px)`; mark.style.width = `${Math.max(24, view.contentDOM.clientWidth - left)}px`;
  };
  // Near the top or bottom of what's visible, the page scrolls: faster the closer you are.
  const glide = () => {
    const page = scroller === document.scrollingElement, vv = window.visualViewport, r = page ? { top: 0, bottom: vv ? vv.height : innerHeight } : scroller.getBoundingClientRect(), edge = Math.min(64, (r.bottom - r.top) / 4);
    const past = y < r.top + edge ? y - r.top - edge : y > r.bottom - edge ? y - r.bottom + edge : 0;
    if (past) { const was = scroller.scrollTop; scroller.scrollTop += Math.max(-1, Math.min(1, past / edge)) * 14; if (scroller.scrollTop !== was) track(); }
    raf = requestAnimationFrame(glide);
  };
  const end = (back: boolean) => {
    if (over_) return; over_ = true; cancelAnimationFrame(raf); document.body.classList.remove("lg-dragging"); mark.remove(); removeEventListener("keydown", esc, true); removeEventListener("blur", away);
    view.dispatch({ effects: setMoving.of({ lines: null, cls: "" }) });
    if (back && !calm()) { ghost.classList.add("home"); ghost.style.transform = ""; setTimeout(() => ghost.remove(), 200); } else ghost.remove();
  };
  const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(true); } }, away = () => end(true);
  addEventListener("keydown", esc, true); addEventListener("blur", away);
  raf = requestAnimationFrame(glide); track();
  return {
    move(nx, ny) { if (over_) return; x = nx; y = ny; track(); },
    cancel: () => end(true),
    drop() {
      if (over_) return; const t = target; if (!t || c.text !== text) return end(true); end(false);
      const s = view.state.selection.main, l = view.state.doc.lineAt(s.head), on = l.number - 1, fromEnd = l.to - s.head, inside = view.hasFocus && isMoved(on), away_ = view.hasFocus && !inside;
      const r = c.run({ do: "drop", docId: doc.id, lines: tops, at: t.at, depth: t.depth }, (res) => (away_ || res.line == null ? null : { line: res.line + (inside && !many ? on - first : 0), fromEnd: inside ? fromEnd : 0 }));
      if (r.ok && r.line != null) { if (!finger) view.focus(); c.flash(r.line); }
    },
  };
}
