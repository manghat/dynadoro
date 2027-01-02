import { useSyncExternalStore } from "react";

export type Size = "phone" | "tablet" | "desktop";
const phone = matchMedia("(max-width: 699px), (pointer: coarse) and (max-height: 480px)");
const desktop = matchMedia("(min-width: 1080px)"), coarse = matchMedia("(pointer: coarse)");
export const size = (): Size => (phone.matches ? "phone" : desktop.matches ? "desktop" : "tablet");
/** Room for the map: its columns and the lists beside them. */
export const mapRoom = matchMedia("(min-width: 781px)");
export const touch = () => coarse.matches;
const all = [phone, desktop, coarse];
const on = (f: () => void) => { all.forEach((m) => m.addEventListener("change", f)); return () => all.forEach((m) => m.removeEventListener("change", f)); };
/** Written on <html>, where the CSS variants read it, before anything paints. */
export function markSize() {
  const mark = () => { document.documentElement.dataset.size = size(); document.documentElement.toggleAttribute("data-touch", touch()); };
  mark(); on(mark);
}
export const useSize = () => useSyncExternalStore(on, size);
export const useTouch = () => useSyncExternalStore(on, touch);

// Is the on-screen keyboard up? It covers the bottom of the visual viewport (iOS) or shrinks the window (Android).
let tall = 0, tallW = 0;
const kb = () => {
  if (!coarse.matches) return false;
  if (innerWidth !== tallW) { tallW = innerWidth; tall = 0; }
  tall = Math.max(tall, innerHeight);
  return tall - (visualViewport?.height ?? innerHeight) * (visualViewport?.scale ?? 1) > 140;
};
const onKb = (f: () => void) => { visualViewport?.addEventListener("resize", f); addEventListener("resize", f); return () => { visualViewport?.removeEventListener("resize", f); removeEventListener("resize", f); }; };
export const useKeyboard = () => useSyncExternalStore(onKb, kb);

// The editor's key row, which it puts straight into <body>. The editor decides when it's up (a phone with a real keyboard
// has it too), so ask whether it's there rather than work it out again. Its height, or 0.
const keys = () => document.querySelector<HTMLElement>("body > .kr .kr-row")?.offsetHeight ?? 0;
const onKeys = (f: () => void) => { const seen = new MutationObserver(f); seen.observe(document.body, { childList: true }); return () => seen.disconnect(); };
export const useKeyRow = () => useSyncExternalStore(onKeys, keys);
