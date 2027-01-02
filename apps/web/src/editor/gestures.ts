// The pointer and the finger on the page. A mouse drags a number or a grip; a finger swipes a line, or holds still on it
// to lift it. Scrolling is always the browser's: nothing here starts until a finger has clearly gone sideways, or has
// stayed put long enough to mean it.
import { setMoving } from "./decorate";
import { dial, type Dial } from "./dial";
import { lift, type Lift } from "./drag";
import { check, numberOn } from "./commands";
import type { Controller } from "./controller";
import { openChip, pressChip } from "./dates";
import { BOX_RE, leadOf } from "./text";
import { subEnd } from "@dynadoro/core";
import { tried } from "@/state/tried";
import { Transaction } from "@codemirror/state";

export interface Swipe { line: number; dx: number; open: boolean; past: boolean }
export const HOLD = 380, PAST = 72;
const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* not on this phone */ } };

export interface Token { kind: "url" | "wiki" | "tag"; value: string; from: number; to: number }
/** The link or tag at a document position. */
export function tokenAt(c: Controller, pos: number): Token | null {
  const { state } = c.view, l = state.doc.lineAt(pos), { doc, lines } = c.page(state), at = pos - l.from;
  for (const t of c.core.tokens(l.text, doc.kind, lines[l.number - 1])) {
    if (at < t.from || at > t.to) continue;
    const span = { from: l.from + t.from, to: l.from + t.to };
    if (t.wiki) return { kind: "wiki", value: t.wiki, ...span };
    if (t.href) return { kind: "url", value: t.href, ...span };
    if (t.tag) return { kind: "tag", value: t.tag.toLowerCase(), ...span };
  }
  return null;
}
export function follow(c: Controller, t: Token) { if (t.kind === "tag") c.props.onOpenTag(t.value); else c.props.onOpenLink(t.value); }
/** A click on something that isn't text to edit: a link showing its label, or a checkbox. */
function pressed(c: Controller, target: Element, x: number, y: number, mod: boolean): boolean {
  const { view } = c, pos = view.posAtCoords({ x, y }, false), box = target.closest(".md-box");
  if (box) {
    const l = view.state.doc.lineAt(pos), ind = leadOf(l.text).length, m = BOX_RE.exec(l.text.slice(ind));
    if (m) { const i = l.from + ind + m[0].indexOf("[") + 1; view.dispatch({ changes: { from: i, to: i + 1, insert: m[1] === " " ? "x" : " " }, annotations: Transaction.userEvent.of("input") }); return true; }
  }
  if (!mod && !target.closest(".hl-wiki.shut, .hl-mdl.shut")) return false;
  const t = tokenAt(c, pos); if (!t) return false; follow(c, t); return true;
}

export function gestures(c: Controller, page: HTMLElement, onSwipe: (s: Swipe | null) => void): { stop(): void; closeSwipe(): void } {
  const off: (() => void)[] = [], on = <K extends keyof HTMLElementEventMap>(el: EventTarget, k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { el.addEventListener(k, f as EventListener, o); off.push(() => el.removeEventListener(k, f as EventListener, o)); };
  const { view } = c;
  const swallowClick = () => { const f = (e: Event) => { e.stopPropagation(); e.preventDefault(); }; addEventListener("click", f, true); setTimeout(() => removeEventListener("click", f, true), 60); };

  // ─── Mouse ───
  let touchedAt = 0;
  on(view.contentDOM, "mousedown", (e) => {
    if (e.button || Date.now() - touchedAt < 800) return;
    const target = e.target as Element, mod = e.metaKey || e.ctrlKey;
    const chip = target.closest<HTMLElement>(".hl-date"); if (chip && !e.shiftKey && !e.altKey && !mod && !view.composing) { e.preventDefault(); e.stopImmediatePropagation(); return pressChip(c, chip, e); }
    if (!e.shiftKey && !e.altKey && pressed(c, target, e.clientX, e.clientY, mod)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    // The marks keep still until the button comes up, so the words don't shift under a selection.
    c.heldHead = view.hasFocus ? view.state.selection.main.head : -1; c.holdMarks = true;
    const up = () => { removeEventListener("mouseup", up, true); setTimeout(() => { c.holdMarks = false; c.refresh(); }, 0); }; addEventListener("mouseup", up, true);
    const num = target.closest(".hl-num"); if (!num || e.detail > 1 || e.shiftKey || e.altKey || mod) return;
    const n = numberOn(c, view.state.doc.lineAt(view.posAtDOM(num)).number - 1), x0 = e.clientX, y0 = e.clientY, pos = view.posAtCoords({ x: x0, y: y0 }, false); if (!n) return;
    e.preventDefault(); e.stopImmediatePropagation(); view.focus(); view.dispatch({ selection: { anchor: pos }, userEvent: "select.pointer" });
    let d: Dial | null = null, sideways = false;
    const move = (m: MouseEvent) => {
      m.preventDefault();
      if (d) return d.turn(m.clientY, m.shiftKey);
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!sideways) { if (Math.hypot(dx, dy) < 4) return; if (Math.abs(dy) > Math.abs(dx)) { d = dial(c, n, y0); return d?.turn(m.clientY, m.shiftKey); } sideways = true; }
      view.dispatch({ selection: { anchor: pos, head: view.posAtCoords({ x: m.clientX, y: m.clientY }, false) }, userEvent: "select.pointer" });
    };
    const done = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", done); d?.release(); };
    addEventListener("mousemove", move); addEventListener("mouseup", done);
  }, { capture: true });
  on(page, "mousemove", (e) => { if (!c.touch) c.hover(c.itemAtY(e.clientY)); });
  on(page, "mouseleave", () => c.hover(-1));
  // Below the last line is still the page.
  on(page, "mousedown", (e) => { if (e.button === 0 && !(e.target as Element).closest("button, a, textarea, .cm-content, .lg-slot, .lg-ac, .lg-chip") && e.clientY > view.contentDOM.getBoundingClientRect().bottom) { e.preventDefault(); c.focus("end"); } });
  on(page, "pointerdown", (e) => {
    const g = (e.target as Element).closest<HTMLElement>("[data-grip]"); if (!g || e.button || e.pointerType === "touch" || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    let l: Lift | null = null, failed = false;
    const move = (m: PointerEvent) => { if (failed) return; if (!l) { if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return; l = lift(c, +g.dataset.grip!, e.clientX, e.clientY, false); if (!l) { failed = true; return; } } m.preventDefault(); l.move(m.clientX, m.clientY); };
    const up = () => { stop(); if (l) { swallowClick(); l.drop(); } }, cancel = () => { stop(); l?.cancel(); };
    const stop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", cancel); };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", cancel);
  });

  // ─── Touch ───
  let mode: "" | "wait" | "scroll" | "swipe" | "lift" | "dial" = "", id = -1, x0 = 0, y0 = 0, line = -1, hold = 0, l: Lift | null = null, d: Dial | null = null, sw: Swipe | null = null, target: Element | null = null;
  const show = (s: Swipe | null) => { sw = s; page.style.setProperty("--sx", `${s?.dx ?? 0}px`); view.dispatch({ effects: setMoving.of(s ? { lines: [s.line, subEnd(c.page(view.state).lines, s.line)], cls: s.open || !s.dx ? "ln-slide rest" : "ln-slide" } : { lines: null, cls: "" }) }); onSwipe(s); };
  const quiet = (yes: boolean) => document.body.classList.toggle("lg-held", yes);
  // A touch keeps going to what it started on, even once CodeMirror has drawn that line again and it's off the page: so
  // that's what is listened to, for as long as the finger is down.
  let letGo = () => {};
  const listen = (el: EventTarget) => {
    letGo(); const o = { passive: false }; el.addEventListener("touchmove", moved as EventListener, o); el.addEventListener("touchend", ended as EventListener, o); el.addEventListener("touchcancel", stopped);
    letGo = () => { el.removeEventListener("touchmove", moved as EventListener); el.removeEventListener("touchend", ended as EventListener); el.removeEventListener("touchcancel", stopped); letGo = () => {}; };
  };
  const reset = () => { letGo(); clearTimeout(hold); mode = ""; id = -1; l = null; d = null; quiet(false); };
  on(page, "touchstart", (e) => {
    touchedAt = Date.now();
    if (e.touches.length > 1) { clearTimeout(hold); l?.cancel(); d?.cancel(); if (mode === "swipe") show(null); reset(); mode = "scroll"; return; }
    target = e.target as Element; listen(target);
    if (sw?.open) { if (target.closest(".lg-swipe")) { mode = "scroll"; return; } show(null); }
    const t = e.touches[0]; id = t.identifier; x0 = t.clientX; y0 = t.clientY; line = c.itemAtY(y0); mode = "wait";
    if (line < 0 || target.closest(".lg-slot, .lg-ans button, textarea")) { mode = "scroll"; return; }
    clearTimeout(hold);
    hold = window.setTimeout(() => {
      if (mode !== "wait") return;
      const num = target!.closest(".hl-num"), n = num ? numberOn(c, line) : null;
      if (n) { d = dial(c, n, y0, () => buzz(4)); if (d) { mode = "dial"; quiet(true); buzz(); } return; }
      // While you're writing, holding on the words is the phone's own way to select them. The dot still lifts.
      if (line === c.root || (view.hasFocus && target!.closest(".cm-content"))) return;
      l = lift(c, line, x0, y0, true); if (l) { mode = "lift"; quiet(true); buzz(12); }
    }, HOLD);
  }, { passive: true });
  const moved = (e: TouchEvent) => {
    const t = [...e.changedTouches].find((q) => q.identifier === id); if (!t || !mode || mode === "scroll") return;
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if (mode === "wait") {
      if (Math.hypot(dx, dy) < 9) return;
      clearTimeout(hold); const kind = c.page(view.state).lines[line]?.type;
      if (Math.abs(dx) < Math.abs(dy) * 1.5 || !view.state.selection.main.empty || !kind || kind === "blank" || kind === "code" || line === c.root || x0 < 20) { mode = "scroll"; return; }
      mode = "swipe";
    }
    if (e.cancelable) e.preventDefault();
    if (mode === "lift") return l?.move(t.clientX, t.clientY);
    if (mode === "dial") return d?.turn(t.clientY);
    const kind = c.page(view.state).lines[line].type, can = dx < 0 || (kind !== "q" && kind !== "comment"), pull = can ? dx : dx * 0.15, past = can && Math.abs(dx) >= PAST;
    if (past && !sw?.past) buzz();
    show({ line, dx: Math.max(-220, Math.min(140, pull)), open: false, past });
  };
  const ended = (e: TouchEvent) => {
    touchedAt = Date.now(); clearTimeout(hold); const was = mode;
    if (was === "wait" && target && (target.closest(".hl-date") ? openChip(c, target.closest<HTMLElement>(".hl-date")!) : pressed(c, target, x0, y0, false))) e.preventDefault();
    else if (was === "lift") { e.preventDefault(); l?.drop(); }
    else if (was === "dial") { e.preventDefault(); d?.release(); }
    else if (was === "swipe" && sw) {
      e.preventDefault(); const s = sw;
      if (s.dx <= -PAST) { show({ ...s, open: true, dx: -SWIPE_W }); tried.tick("left"); } else { show(null); if (s.past && s.dx > 0) { const was = c.page(view.state).lines[s.line]?.done; check(c, [s.line]); if (!was) tried.tick("done"); } }
    }
    reset();
  };
  const stopped = () => { l?.cancel(); d?.cancel(); if (mode === "swipe") show(null); reset(); };
  on(page, "contextmenu", (e) => { if (mode === "lift" || mode === "dial" || mode === "swipe") e.preventDefault(); });
  on(document, "selectstart" as "select", (e) => { if (mode === "lift" || mode === "dial" || mode === "swipe") e.preventDefault(); });
  const closeSwipe = () => { if (sw?.open) show(null); };
  addEventListener("scroll", closeSwipe, { capture: true, passive: true }); off.push(() => removeEventListener("scroll", closeSwipe, true));
  return { closeSwipe, stop() { reset(); off.forEach((f) => f()); } };
}
export const SWIPE_W = 204;
