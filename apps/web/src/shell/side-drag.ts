// Dragging rows of the sidebar with a mouse: a line shows where they'd land, and how far in (the level) follows the
// pointer. Straight to the DOM, as it happens many times a second. Touch has Move in each row's menu instead.
import { leafOf, type Core, type SideNode } from "@dynadoro/core";
import { isPlan, type Side } from "./side";

/** How far each level goes in. */
export const STEP = 16;
type Drop = { el: Element; say: string; spring?: string } & ({ dir: string; after?: string | null } | { pin: number } | { list: number }) | { line: { y: number; d: number }; dir: string; after: string | null; say: string };
const inside = (n: SideNode, path: string) => `${n.path ?? n.dir}/`.startsWith(`${path}/`);
const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
/** When a drag last ended: the click that comes with letting go isn't a click. */
export const dragged = { at: 0 };

/** A step, or a line of one of the lists, picked up on the map. `list`: the one it's on. */
export interface Carried { docId: string; line: number; list: number; name: string }

export function pressRow(e: React.PointerEvent, el: HTMLElement, o: { side: Side; core: Core; pin: boolean; pins(): HTMLElement | null; scroll(): HTMLElement | null; carry?: Carried }) {
  const { side, core, carry } = o, tree = side.tree.current, id = el.dataset.n; if (e.button || e.ctrlKey || e.pointerType === "touch" || !tree || (!id && !carry) || side.ui.get().edit || side.ui.get().jumping) return;
  const x0 = e.clientX, y0 = e.clientY; let x = x0, y = y0, nodes: SideNode[] = [], ghost: HTMLElement | null = null, line: HTMLElement | null = null, to: Drop | null = null, spring = "", springT = 0, raf = 0;
  const mine = (n: SideNode) => nodes.some((m) => m.id === n.id || (!!m.path && inside(n, m.path)));
  const lit = () => document.querySelectorAll("[data-into]").forEach((i) => i.removeAttribute("data-into"));

  function drop(): Drop | null {
    if (side.mapOn()) {
      const day = [...document.querySelectorAll<HTMLElement>("[data-day]")].find((d) => { const b = d.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y < b.bottom; });
      if (day) { const list = +day.dataset.day!, to = day.dataset.name; return carry ? (carry.list === list ? null : { el: day, list, say: `To ${to}` }) : nodes.some((n) => n.doc?.kind === "project") ? { el: day, list, say: `${nodes.length > 1 ? "Next steps" : "Next step"} to ${to}` } : null; }
      if (carry) return null;
    }
    const pinEl = o.pins(), pinBox = pinEl?.getBoundingClientRect(), box = tree!.getBoundingClientRect();
    if (pinEl && pinBox && y >= pinBox.top - 4 && y < pinBox.bottom && x < pinBox.right + 30) return nodes.every((n) => n.doc && !isPlan(n)) ? { el: pinEl, pin: [...pinEl.querySelectorAll("[data-n]")].filter((r) => mid(r.getBoundingClientRect()) < y).length, say: "Keep at the top" } : null;
    if (o.pin || x < box.left - 40 || x > box.right + 40) return null;
    const rows = [...tree!.querySelectorAll<HTMLElement>("[data-n]")].map((r) => ({ el: r, n: side.node(r.dataset.n)!, d: +r.dataset.d!, rc: r.getBoundingClientRect() })).filter((r) => r.n && !mine(r.n));
    const over = rows.find((r) => y >= r.rc.top && y < r.rc.bottom);
    if (over?.n.path) { const f = (y - over.rc.top) / over.rc.height; if (f > 0.25 && f < 0.75) return { el: over.el, dir: over.n.path, spring: core.side.isShut(over.n.path) ? over.n.path : undefined, say: `Into ${over.n.name}` }; }
    const i = rows.filter((r) => mid(r.rc) < y).length, prev = rows[i - 1], next = rows[i];
    const hi = prev ? prev.d + (prev.n.path && !core.side.isShut(prev.n.path) ? 1 : 0) : 0, lo = Math.min(hi, next ? next.d : 0), d = Math.min(hi, Math.max(lo, Math.round((x - box.left - 14) / STEP)));
    let dir = side.ui.get().only ?? "", after: SideNode | null = null;
    if (prev) { if (d > prev.d) dir = prev.n.path!; else { after = prev.n; for (let k = prev.d; k > d; k--) after = side.node(`f/${after!.dir}`); dir = after!.dir; } }
    // The line shows where it will really be: folders stay above pages.
    const fs = rows.filter((r) => r.n.dir === dir && r.n.path), pages = nodes.some((n) => n.doc);
    let at = next ? next.rc.top : prev ? prev.rc.bottom : box.top;
    if (fs.length && (pages ? !after?.doc : after?.doc)) { const end = fs.at(-1)!.n.path!; at = rows.filter((r) => inside(r.n, end)).at(-1)!.rc.bottom; }
    return { line: { y: at - box.top, d }, dir, after: after?.id ?? null, say: dir ? `Into ${leafOf(dir)}` : "To the top level" };
  }
  function draw() {
    lit(); to = drop();
    tree!.querySelectorAll<HTMLElement>("[data-n]").forEach((r) => { const n = side.node(r.dataset.n); r.toggleAttribute("data-moving", !!n && !o.pin && mine(n)); });
    if (to && "el" in to) to.el.setAttribute("data-into", "");
    const l = to && "line" in to ? to.line : null; line!.hidden = !l; if (l) { line!.style.top = `${l.y - 1}px`; line!.style.left = `${8 + l.d * STEP}px`; }
    ghost!.lastElementChild!.textContent = to?.say ?? ""; ghost!.style.transform = `translate(${Math.min(x + 14, innerWidth - ghost!.offsetWidth - 8)}px, ${y + 8}px)`;
    // Rest on a folded folder and it opens.
    const s = (to && "spring" in to && to.spring) || ""; if (s !== spring) { clearTimeout(springT); spring = s; if (s) springT = window.setTimeout(() => { core.dispatch({ do: "shut", paths: [s], on: false }); requestAnimationFrame(() => ghost && draw()); }, 600); }
  }
  function begin() {
    if (!carry) {
      if (o.pin || !side.ui.get().sel.includes(id!)) side.pick(id!);
      nodes = o.pin ? [side.node(id)!] : side.picked(); if (!nodes.length || !nodes[0]) return end(false);
    }
    ghost = document.createElement("div"); ghost.className = "side-ghost"; ghost.append(Object.assign(document.createElement("span"), { textContent: carry ? carry.name : nodes.length === 1 ? nodes[0]!.name : `${nodes.length} items` }), document.createElement("small")); document.body.append(ghost);
    line = document.createElement("div"); line.className = "side-drop"; tree!.append(line); document.body.classList.add("side-dragging"); document.body.classList.toggle("side-pinning", !carry && nodes.every((n) => n.doc && !isPlan(n)));
    const tick = () => { const b = o.scroll(), r = b?.getBoundingClientRect(), by = !r ? 0 : y > r.bottom - 30 ? 9 : y < r.top + 20 && y > r.top - 16 ? -9 : 0; if (b && by) { const was = b.scrollTop; b.scrollTop += by; if (b.scrollTop !== was) draw(); } raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); draw();
  }
  const moved = (m: PointerEvent) => { x = m.clientX; y = m.clientY; if (ghost) draw(); else if (Math.hypot(x - x0, y - y0) > 5) begin(); };
  function end(put: boolean) {
    for (const [k, f] of on) removeEventListener(k, f as EventListener, true);
    clearTimeout(springT); cancelAnimationFrame(raf); if (!ghost) return;
    ghost.remove(); line?.remove(); ghost = null; lit(); document.body.classList.remove("side-dragging", "side-pinning"); dragged.at = Date.now(); tree!.querySelectorAll("[data-moving]").forEach((r) => r.removeAttribute("data-moving"));
    if (!put || !to) return; const ids = nodes.map((n) => n.id);
    if ("list" in to) { if (carry) side.planStep(carry.docId, carry.line, to.list); else side.planNext(ids, to.list); } else if ("pin" in to) side.pinAt(ids, to.pin); else { const { dir } = to; side.move(ids, dir, to.after, nodes.every((n) => n.dir === dir)); side.focus(); }
  }
  const on: [string, unknown][] = [["pointermove", moved], ["pointerup", () => end(true)], ["pointercancel", () => end(false)], ["blur", (b: Event) => b.target === window && end(false)], ["keydown", (k: KeyboardEvent) => { if (k.key === "Escape" && ghost) { k.preventDefault(); k.stopPropagation(); end(false); } }]];
  for (const [k, f] of on) addEventListener(k, f as EventListener, true);
}
