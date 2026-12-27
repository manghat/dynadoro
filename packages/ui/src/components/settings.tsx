import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { cn } from "@dynadoro/ui/lib/utils";
import { useId, type CSSProperties, type ReactNode } from "react";

/** Rows that belong together. One surface, hairlines between, no cards inside cards. */
export function Group({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-line rounded-xl bg-tint/3 px-4 ring-1 ring-inset ring-line", className)}>{children}</div>;
}
/** What it is (and a line on what it does) on the left, its control on the right; `stack` puts a wide control underneath. */
export function Row({ name, sub, children, stack, id, htmlFor }: { name: ReactNode; sub?: ReactNode; children?: ReactNode; stack?: boolean; id?: string; htmlFor?: string }) {
  const Name = htmlFor ? "label" : "span";
  return (
    <div className={cn("flex min-h-13 gap-x-4 gap-y-2.5 py-3", stack ? "flex-col items-start" : "flex-wrap items-center justify-between")}>
      <span className={cn("flex min-w-0 flex-col gap-0.5", !stack && "flex-[1_1_190px]")}>
        <Name id={id} htmlFor={htmlFor} className="font-medium">{name}</Name>
        {sub && <span className="text-[12.5px] leading-snug text-muted phone:text-[14px]">{sub}</span>}
      </span>
      {children}
    </div>
  );
}
export function SwitchRow({ name, sub, on, onChange }: { name: string; sub?: ReactNode; on: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-4 py-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><span id={id} className="font-medium">{name}</span>{sub && <span className="text-[12.5px] leading-snug text-muted phone:text-[14px]">{sub}</span>}</span>
      <BaseSwitch.Root checked={on} onCheckedChange={onChange} aria-labelledby={id} className="relative h-6 w-10.5 shrink-0 rounded-full bg-tint/18 transition-colors data-checked:bg-focus-b touch:h-7.5 touch:w-12.5 after:absolute after:-inset-2.5">
        <BaseSwitch.Thumb className="absolute top-0.5 left-0.5 size-5 rounded-full bg-knob shadow-sm transition-transform data-checked:translate-x-4.5 touch:size-6.5 touch:data-checked:translate-x-5" />
      </BaseSwitch.Root>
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
export function Section({ id, title, sub, children }: { id: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="flex flex-col gap-2.5 pt-7">
      <div className="flex flex-wrap items-baseline gap-x-3 px-0.5"><h2 id={`${id}-h`} className="text-[17px] font-semibold tracking-[-.015em] phone:text-[19px]">{title}</h2><p className="text-[12.5px] text-muted phone:text-[14px]">{sub}</p></div>
      {children}
    </section>
  );
}
