import { useEffect, useState, type ComponentType, type ReactNode } from "react";

/** Something fetched after the page is up. Not React's `lazy`: that holds a new thing back for 300 ms even when its code
 *  has already arrived, and the letters typed after the first ⌘K went to the page instead. */
export function later<P extends object = object>(load: () => Promise<ComponentType<P>>) {
  let C: ComponentType<P> | null = null, coming: Promise<void> | null = null;
  return { get: () => C, fetch: () => (coming ??= load().then((c) => { C = c; }, () => { coming = null; })) };
}
/** Drawn from the first time it's asked for, then kept so it can close as well as open. */
export function Once({ when, of }: { when: boolean; of: ReturnType<typeof later<object>> }) {
  const [on, set] = useState(false), [, came] = useState(0), C = of.get();
  useEffect(() => { if (when) { set(true); if (!of.get()) void of.fetch().then(() => came((n) => n + 1)); } }, [when, of]);
  return C && (on || when) ? <C /> : null;
}

/** Always there, but its real self comes a moment later. `now` looks the same meanwhile; pressed early, it opens when it comes. */
export function Soon<P extends { openAt?: string }>({ of, now, ...rest }: { of: ReturnType<typeof later<P>>; now: (press: (which: string) => void) => ReactNode } & Omit<P, "openAt" | "of" | "now">) {
  const [, came] = useState(0), [openAt, press] = useState<string>(), C = of.get();
  useEffect(() => { let here = true; if (!of.get()) void of.fetch().then(() => { if (here) came(1); }); return () => { here = false; }; }, [of]);
  return C ? <C {...(rest as unknown as P)} openAt={openAt} /> : now(press);
}
