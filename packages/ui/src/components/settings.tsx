import { cn } from "@dynadoro/ui/lib/utils";
import { createContext, use, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

// ─── Search ───
// What's being searched for, or "" when everything shows. A row that doesn't match isn't drawn; Group and Section go when
// nothing is left in them. `data-row` is what counts as something.
export const Finding = createContext("");
/** Every typed word is somewhere in what's said. Text here has curly apostrophes; keyboards type straight ones. */
export const matches = (q: string, ...said: unknown[]) => { const t = said.filter((x) => typeof x === "string").join(" ").toLowerCase(); return q.toLowerCase().replace(/'/g, "’").split(/\s+/).every((w) => t.includes(w)); };
/** Decided when you type, so a row doesn't leave while you're changing it. */
export function useFound(...said: unknown[]) { const q = use(Finding); return useMemo(() => matches(q, ...said), [q]); }
/** Things that stay or go together, such as a caption and its rows. */
export function Found({ find, children }: { find: string; children: ReactNode }) { return useFound(find) ? children : null; }
const EMPTY = "not-has-[[data-row]:not([hidden]_*)]:hidden";
/** Goes over the sections, and says so when nothing is found. */
export function Finder({ q, children, className }: { q: string; children: ReactNode; className?: string }) {
  return <div className={cn("group/find", className)}><Finding value={q}>{children}</Finding><div aria-live="polite">{q && <p className="pt-7 text-[13px] text-muted group-has-[[data-row]:not([hidden]_*)]/find:hidden phone:text-[15px]">Nothing matches “{q}”. Try a shorter word.</p>}</div></div>;
}
/** Rows from somewhere else, which may come late: one thing, found by what it says. It's never taken down, only hidden. */
export function FoundBlock({ find, children }: { find: string; children: ReactNode }) {
  const q = use(Finding), ref = useRef<HTMLDivElement>(null), [at, found] = useState("");
  useEffect(() => {
    const look = () => { if (matches(q, find, ref.current!.textContent)) { found(q); seen.disconnect(); } }, seen = new MutationObserver(look);
    if (q) { seen.observe(ref.current!, { childList: true, subtree: true, characterData: true }); look(); }
    return () => seen.disconnect();
  }, [q, find]);
  return <div ref={ref} hidden={!!q && at !== q}><Finding value=""><Group>{children}</Group></Finding></div>;
}

/** Rows that belong together. One surface, hairlines between, no cards inside cards. */
export function Group({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-line rounded-xl empty:hidden bg-tint/3 px-4 ring-1 ring-inset ring-line", className)}>{children}</div>;
}
/** What it is (and a line on what it does) on the left, its control on the right; `stack` puts a wide control underneath.
 *  `find`: other words for it. */
export function Row({ name, sub, find, children, stack, id, htmlFor }: { name: ReactNode; sub?: ReactNode; find?: string; children?: ReactNode; stack?: boolean; id?: string; htmlFor?: string }) {
  const Name = htmlFor ? "label" : "span";
  if (!useFound(name, sub, find)) return null;
  return (
    <div data-row className={cn("flex min-h-13 gap-x-4 gap-y-2.5 py-3", stack ? "flex-col items-start" : "flex-wrap items-center justify-between")}>
      <span className={cn("flex min-w-0 flex-col gap-0.5", !stack && "flex-[1_1_190px]")}>
        <Name id={id} htmlFor={htmlFor} className="font-medium">{name}</Name>
        {sub && <span className="text-[12.5px] leading-snug text-muted phone:text-[14px]">{sub}</span>}
      </span>
      {children}
    </div>
  );
}
export function SwitchRow({ name, sub, find, on, onChange }: { name: string; sub?: ReactNode; find?: string; on: boolean; onChange(on: boolean): void }) {
  const id = useId();
  if (!useFound(name, sub, find)) return null;
  return (
    <div data-row className="flex items-center gap-4 py-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span id={id} className="font-medium">{name}</span>{sub && <span className="text-[12.5px] leading-snug text-muted phone:text-[14px]">{sub}</span>}</span>
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} aria-labelledby={id} className="group relative h-6 w-10.5 shrink-0 rounded-full bg-tint/18 transition-colors aria-checked:bg-focus-b touch:h-7.5 touch:w-12.5 after:absolute after:-inset-2.5">
        <span className="absolute top-0.5 left-0.5 size-5 rounded-full bg-knob shadow-sm transition-transform group-aria-checked:translate-x-4.5 touch:size-6.5 touch:group-aria-checked:translate-x-5" />
      </button>
    </div>
  );
}
/** One of a few. Real radio buttons underneath, so arrows and screen readers work as anywhere. */
export function Segments<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange(v: T): void; className?: string }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-tint/5 p-0.75 ring-1 ring-inset ring-line", className)}>
      {options.map(([id, text]) => (
        <label key={id} className="relative inline-flex h-7 items-center justify-center rounded-sm px-2.75 text-[12.5px] font-medium whitespace-nowrap text-muted transition-colors hover:text-ink has-checked:bg-surface has-checked:text-ink has-checked:shadow-sm has-checked:ring-1 has-checked:ring-inset has-checked:ring-line-hi has-focus-visible:outline-2 has-focus-visible:outline-ring touch:h-11 touch:px-3.5 touch:text-[15px] light:has-checked:bg-surface">
          <input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} className="absolute inset-0 m-0 size-full cursor-default opacity-0" />{text}
        </label>
      ))}
    </div>
  );
}
export function Slider({ id, value, min, max, step = 1, onChange, onDone, label }: { id?: string; value: number; min: number; max: number; step?: number; onChange(v: number): void; onDone?(): void; label: string }) {
  return <input id={id} aria-label={label} type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(+e.target.value)} onPointerUp={onDone} onKeyUp={onDone}
    style={{ "--v": `${((value - min) / (max - min)) * 100}%` } as CSSProperties} className="slider h-6 w-42 touch:h-11 phone:w-full" />;
}
/** Its own name finds all of it. */
export function Section({ id, title, sub, children }: { id: string; title: string; sub: string; children: ReactNode }) {
  const q = use(Finding);
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("flex flex-col gap-2.5 pt-7", q && EMPTY)}>
      <div className="flex flex-wrap items-baseline gap-x-3 px-0.5"><h2 id={`${id}-h`} className="text-[17px] font-semibold tracking-[-.015em] phone:text-[19px]">{title}</h2><p className="text-[12.5px] text-muted phone:text-[14px]">{sub}</p></div>
      <Finding value={matches(q, title) ? "" : q}>{children}</Finding>
    </section>
  );
}
