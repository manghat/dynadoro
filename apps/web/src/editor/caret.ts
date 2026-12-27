// The caret on a desk: drawn over the page, as tall as the letters rather than the line, with a calm blink that waits
// while you type (Settings → Type picks its shape). A phone keeps its own caret, handles and menu, and so does anyone
// composing (an accent, an IME, dictation), where the browser knows best.
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { isTouch, type Controller } from "./controller";

interface Spot { x: number; y: number; w: number; h: number; ch: string; font: string; key: string }
export const drawnCaret = (ctrl: Controller) => ViewPlugin.fromClass(class {
  el = document.createElement("div"); blink = 0; at = "";
  constructor(readonly view: EditorView) {
    this.el.className = "lg-caret"; this.el.setAttribute("aria-hidden", "true"); view.scrollDOM.append(this.el);
    window.addEventListener("focus", this.ask); window.addEventListener("blur", this.ask); this.ask();
  }
  update(u: ViewUpdate) {
    if (u.docChanged || u.selectionSet) this.wake();
    if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.transactions.length) this.ask();
  }
  ask = () => this.view.requestMeasure({ key: this, read: () => this.read(), write: (s) => this.write(s) });
  read(): Spot | null {
    const { view } = this, s = view.state.selection.main;
    if (isTouch() || !view.hasFocus || !document.hasFocus() || !s.empty || view.composing) return null;
    const box = view.scrollDOM.getBoundingClientRect(), l = view.state.doc.lineAt(s.head), next = s.head < l.to ? view.coordsForChar(s.head) : null, c = next ?? view.coordsAtPos(s.head, -1) ?? view.coordsAtPos(s.head, 1); if (!c) return null;
    const node = view.domAtPos(s.head, next ? 1 : -1).node, near = node.nodeType === 3 ? node.parentElement! : (node as HTMLElement), cs = getComputedStyle(view.contentDOM.contains(near) ? near : view.contentDOM);
    const code = next ? view.state.sliceDoc(s.head, Math.min(l.to, s.head + 2)) : "", ch = code ? String.fromCodePoint(code.codePointAt(0)!) : "";
    const style = String(ctrl.core.state.settings.caret || "block"), bar = style === "bar", dpr = devicePixelRatio || 1, snap = (n: number) => Math.round(n * dpr) / dpr;
    const full = c.bottom - c.top, h = snap(bar ? full * 0.84 : full), w = bar ? 2 : snap(next && next.right > next.left ? next.right - next.left : parseFloat(cs.fontSize) * 0.6);
    const x = snap((next ? next.left : c.left) - box.left - (bar ? 1 : 0)), y = snap(c.top - box.top + (full - h) / 2);
    return { x, y, w, h, ch: style === "block" ? ch : "", font: cs.font, key: style };
  }
  write(s: Spot | null) {
    this.view.dom.classList.toggle("lg-drawn", !!s); if (!s) { this.at = ""; return; }
    const at = JSON.stringify(s); if (at === this.at) return; this.at = at;
    const { el } = this; el.className = `lg-caret c-${s.key}`; el.textContent = s.ch;
    Object.assign(el.style, { transform: `translate(${s.x}px, ${s.y}px)`, width: `${s.w}px`, height: `${s.h}px`, font: s.font, lineHeight: `${s.h}px` });
    this.wake();
  }
  wake() { this.el.classList.remove("blink"); clearTimeout(this.blink); this.blink = window.setTimeout(() => this.el.classList.add("blink"), 550); }
  destroy() { clearTimeout(this.blink); window.removeEventListener("focus", this.ask); window.removeEventListener("blur", this.ask); this.el.remove(); }
});
