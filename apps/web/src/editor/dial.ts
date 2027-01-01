// Grab a number (docs/PRODUCT.md): drag up or down on it and it turns like a dial, every time after it following. It
// types the number into the text, so the whole turn is one undo.
import { isolateHistory, undo } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { calm, type Controller } from "./controller";
import type { Num } from "./commands";
import { stepNumber } from "./text";
import { tried } from "@/state/tried";

const NOTCH = 18;
export interface Dial { turn(y: number, fine?: boolean): void; release(): void; cancel(): void }
export function dial(c: Controller, n: Num, y0: number, felt?: () => void): Dial | null {
  const { view } = c, over = c.host.parentElement!.querySelector<HTMLElement>(".lg-over"), at = view.coordsAtPos(n.from, 1), end = view.coordsAtPos(n.to, -1); if (!over || !at || !end || view.composing) return null;
  const el = document.createElement("div"); el.className = "lg-dial"; el.setAttribute("aria-hidden", "true"); const b = over.getBoundingClientRect();
  Object.assign(el.style, { left: `${at.left - b.left}px`, top: `${(at.top + at.bottom) / 2 - b.top}px`, minWidth: `${end.right - at.left}px` }); over.append(el);
  document.body.classList.add("lg-dialing"); c.host.parentElement!.classList.add("dialing");
  let to = n.to, value = n.value, acc = 0, y = y0, v = 0, t = performance.now(), fine = false, moved = false, undone = false, raf = 0, closed = false, text = c.text;
  const draw = () => {
    const seq: (number | null)[] = [value]; let a = value, z = value;
    for (let i = 0; i < 2; i++) { const p = stepNumber(a, n.unit, -1, fine), q = stepNumber(z, n.unit, 1, fine); seq.unshift(p === a ? null : p); seq.push(q === z ? null : q); a = p; z = q; }
    el.replaceChildren(...seq.flatMap((x, i) => {
      if (x == null) return []; const o = i - 2 - acc / NOTCH, d = Math.abs(o), row = document.createElement("b"); row.textContent = String(x);
      row.style.transform = `translateY(${(o * 1.55).toFixed(3)}em) scale(${(1 - Math.min(0.3, d * 0.13)).toFixed(3)})`; row.style.opacity = String(Math.max(0, 1 - d * 0.42)); return [row];
    }));
  };
  const put = (x: number) => {
    if (c.text !== text) return false;
    const s = String(x);
    view.dispatch({ changes: { from: n.from, to, insert: s }, selection: { anchor: n.from + s.length }, annotations: moved ? Transaction.userEvent.of("input.type.compose") : [Transaction.userEvent.of("input.type"), isolateHistory.of("before")] });
    moved = true; to = n.from + s.length; value = x; text = c.text; felt?.(); return true;
  };
  const by = (px: number) => {
    acc += px;
    while (!closed && Math.abs(acc) >= NOTCH / 2 + 1) {
      const dir = Math.sign(acc), x = stepNumber(value, n.unit, dir, fine);
      if (x === value) { acc = dir * NOTCH * 0.4; v = 0; break; } // the end of the dial
      acc -= dir * NOTCH; if (!put(x)) return close();
    }
    if (!closed) draw();
  };
  const close = () => {
    if (closed) return; closed = true; cancelAnimationFrame(raf); el.remove(); document.body.classList.remove("lg-dialing"); c.host.parentElement?.classList.remove("dialing");
    removeEventListener("keydown", key, true); removeEventListener("blur", close);
    if (moved) { view.dispatch({ annotations: isolateHistory.of("full") }); if (!undone) tried.tick("turn"); }
  };
  const cancel = () => { const was = moved; undone = true; close(); if (was) undo(view); };
  const key = (e: KeyboardEvent) => { if (/^(Shift|Meta|Alt|Control)$/.test(e.key)) return; if (e.key !== "Escape") return close(); e.preventDefault(); e.stopPropagation(); cancel(); };
  addEventListener("keydown", key, true); addEventListener("blur", close); draw();
  return {
    cancel,
    turn(ny, f = false) { if (closed) return; const now = performance.now(), d = y - ny; v = v * 0.5 + (d / Math.max(1, now - t)) * 0.5; y = ny; t = now; fine = f; by(d); },
    // Let go: a flick keeps turning, slows down and settles on a value.
    release() {
      if (closed) return; let s = performance.now() - t > 70 || calm() ? 0 : Math.max(-1.6, Math.min(1.6, v)), was = performance.now();
      const run = (now: number) => {
        if (closed) return; const dt = Math.min(40, now - was); was = now; s *= Math.pow(0.994, dt);
        if (Math.abs(s) > 0.05 && v) { by(s * dt); if (!closed) raf = requestAnimationFrame(run); return; }
        acc *= Math.pow(0.98, dt); draw(); if (Math.abs(acc) > 0.6 && !calm()) raf = requestAnimationFrame(run); else close();
      };
      raf = requestAnimationFrame(run);
    },
  };
}
