import { useEffect, useRef, type ComponentProps } from "react";
import { useShell } from "./shell";
import type { Core } from "@dynadoro/core";

// One quarter-second beat for everything that counts down. Nothing re-renders for it: each writes its own node.
const beats = new Set<() => void>();
let timer = 0;
export function useBeat(fn: (now: NonNullable<ReturnType<Core["clock"]>>) => void) {
  const { core } = useShell(), latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useEffect(() => {
    const beat = () => { const c = core.clock(); if (c) latest.current(c); };
    beat(); beats.add(beat);
    const off = core.subscribe(beat);
    timer ||= window.setInterval(() => { if (!document.hidden || beats.size > 1) beats.forEach((b) => b()); }, 250);
    return () => { off(); beats.delete(beat); if (!beats.size) { clearInterval(timer); timer = 0; } };
  }, [core]);
}
export function Clock(props: ComponentProps<"span">) {
  const el = useRef<HTMLSpanElement>(null);
  useBeat((c) => { if (el.current && el.current.textContent !== c.text) el.current.textContent = c.text; });
  return <span ref={el} {...props} className={`nums ${props.className ?? ""}`} />;
}
/** The band that fills behind whatever is running: the page's own sign of time passing, used everywhere a run shows. */
export function Band({ rest, className = "" }: { rest?: boolean; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useBeat((c) => { if (el.current) el.current.style.transform = `scaleX(${c.frac})`; });
  return <span ref={el} aria-hidden="true" className={`pointer-events-none absolute inset-0 origin-left transition-transform duration-250 ease-linear ${className}`} style={{ background: rest ? "var(--band-b)" : "var(--band-f)", transform: "scaleX(0)" }} />;
}
