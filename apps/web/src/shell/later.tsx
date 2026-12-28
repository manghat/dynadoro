import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useShell, type Shell } from "./shell";

/** Something fetched after the page is up. Not React's `lazy`: that holds a new thing back for 300 ms even when its code
 *  has already arrived. `fetch` answers whether it came; one that didn't is asked for again next time. */
export function later<P extends object = object>(load: () => Promise<ComponentType<P>>) {
  let C: ComponentType<P> | null = null, coming: Promise<boolean> | null = null;
  return { get: () => C, fetch: () => (coming ??= load().then((c) => { C = c; return true; }, () => { coming = null; return false; })) };
}
const sorry = (s: Shell) => s.say("That didn’t open. Check your connection and try again", undefined, 5000);

/** Drawn from the first time it's asked for, then kept so it can close as well as open. Until its code is here, `Gap`
 *  has the keyboard: what you type next must never land in the page. */
export function Once({ when, of, close, field }: { when: boolean; of: ReturnType<typeof later<object>>; close(): void; /** what the field says, for something you type into */ field?: string }) {
  const s = useShell(), [on, set] = useState(false), [, came] = useState(0), [gap, setGap] = useState(false), [composing, compose] = useState(false), from = useRef<(() => void) | null>(null), C = of.get();
  if (when && !C && !gap) setGap(true);
  if (!when && gap) { setGap(false); compose(false); }
  useEffect(() => {
    if (!when) return;
    set(true); let here = true;
    if (!of.get()) void of.fetch().then((ok) => { if (!here) return; if (ok) came((n) => n + 1); else { close(); sorry(s); } });
    return () => { here = false; };
  }, [when, of, s]); // eslint-disable-line
  // What had the keyboard gets it back. Whatever opened only knows about the gap, which is gone by now.
  useEffect(() => {
    const back = from.current, at = location.hash; if (when || !back) return; from.current = null;
    let n = 0; const look = () => { if (location.hash !== at) return; const a = document.activeElement; if (!a || a === document.body) back(); else if (++n < 20 && a.closest("[data-ending-style], [data-closed]")) requestAnimationFrame(look); };
    requestAnimationFrame(() => requestAnimationFrame(look));
  }, [when]);
  return <>
    {gap && when && <Gap field={field} here={!!C && !composing} close={close} compose={compose} gone={() => setGap(false)} from={from} />}
    {C && (on || when) && !(gap && composing) ? <C /> : null}
  </>;
}
/** Between asking for something and its code arriving. The letters are kept for it (`early`); Esc or a press calls it off. */
function Gap({ field, here, close, compose, gone, from }: { field?: string; here: boolean; close(): void; compose(on: boolean): void; gone(): void; from: { current: (() => void) | null } }) {
  const s = useShell(), box = useRef<HTMLElement>(null), early = s.ui.use((u) => u.early);
  useLayoutEffect(() => {
    const el = document.activeElement as HTMLElement | null, page = !!s.ledger.current?.hasFocus();
    from.current = () => { if (page) s.ledger.current?.focus(); else if (el?.isConnected) el.focus({ preventScroll: true }); };
    s.ui.set({ early: "" }); box.current?.focus({ preventScroll: true });
  }, [s, from]);
  const keys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab" || e.key === "Enter" || (!field && !e.metaKey && !e.ctrlKey && !e.altKey)) e.preventDefault();
  };
  // Its real self takes the focus as it's drawn. Until then this stays, so nothing falls in between.
  const blur = () => { if (here) gone(); };
  return (
    <div className={here ? "pointer-events-none fixed inset-0 z-60" : "fixed inset-0 z-60"} onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}>
      {field ? <input ref={box as React.Ref<HTMLInputElement>} aria-label={field} placeholder={field} value={early} spellCheck={false} autoComplete="off" autoCorrect="off" onChange={(e) => s.ui.set({ early: e.target.value })} onKeyDown={keys} onBlur={blur} onCompositionStart={() => compose(true)} onCompositionEnd={() => compose(false)}
        className="fixed top-[max(12vh,16px)] left-1/2 h-13 w-[min(620px,calc(100vw-24px))] -translate-x-1/2 animate-late rounded-xl bg-surface px-5 text-[16px] shadow-pop ring-1 ring-line-hi outline-none" />
        : <div ref={box as React.Ref<HTMLDivElement>} tabIndex={-1} role="status" aria-label="Opening" onKeyDown={keys} onBlur={blur} className="outline-none" />}
    </div>
  );
}

/** Menus whose buttons are always there, but whose real selves come a moment later. `now` looks the same meanwhile;
 *  pressed early, the menu opens when it comes. */
export function Soon<P extends object>({ of, now, ids, ...rest }: { of: ReturnType<typeof later<P>>; now: () => ReactNode; ids: string[] } & Omit<P, "of" | "now" | "ids">) {
  const s = useShell(), [, came] = useState(0), pressed = s.ui.use((u) => !!u.menu && ids.includes(u.menu)), C = of.get();
  useEffect(() => {
    let here = true;
    if (!of.get()) void of.fetch().then((ok) => { if (!here) return; if (ok) came(1); else if (pressed) { s.ui.set({ menu: null }); sorry(s); } });
    return () => { here = false; };
  }, [of, pressed, s]);
  return C ? <C {...(rest as unknown as P)} /> : now();
}
