import type { ActionPart, RunView } from "@dynadoro/core";
import { Button } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { Check, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import { Band, Clock } from "./clock";
import { keyFor } from "./keys";
import { useShell } from "./shell";

export const Fill = ({ on, size = 24 }: { on: boolean; size?: number }) => (on ? <Pause size={size} fill="currentColor" strokeWidth={0} /> : <Play size={size} fill="currentColor" strokeWidth={0} className="translate-x-[6%]" />);
/** Counting now (even if paused), as opposed to waiting for a yes or finished. */
export const counting = (r: RunView) => !r.held && (r.phase === "running" || r.phase === "paused");

/** The card has its own pause, +5, tick and finish, so of a live run's other actions only the ones it can't show. */
const extra = (r: RunView) => (r.phase !== "running" && r.phase !== "paused" ? r.secondary : r.secondary.filter((a) => (r.held ? a.cmd.do === "end" : a.cmd.do === "wonBreak")));

export function Actions({ r, size = "sm", className }: { r: RunView; size?: "sm" | "lg"; className?: string }) {
  const s = useShell(), rest = (a: ActionPart) => a.rest ?? r.won;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {r.primary && <Button size={size} look={rest(r.primary) ? "rest" : "primary"} title={r.primary.title} onClick={() => s.run(r.primary!.cmd)} className={size === "lg" ? "flex-1" : ""}>{r.primary.icon === "play" && <Play size={12} fill="currentColor" strokeWidth={0} />}{r.primary.label}</Button>}
      {extra(r).map((a) => <Button key={a.label} size={size} look="quiet" title={a.title} onClick={() => s.run(a.cmd)}>{a.label}</Button>)}
    </div>
  );
}

/** The run, whole: the phone's sheet and the mini timer. The surface itself fills as the block runs, as its line does on the page. */
export function RunCard({ r, mini }: { r: RunView; mini?: boolean }) {
  const s = useShell(), live = counting(r), rest = r.isBreak || r.won;
  const Small = ({ label, onClick, children, hot }: { label: string; onClick(): void; children: React.ReactNode; hot?: boolean }) => (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={cn("grid place-items-center rounded-full bg-tint/7 font-semibold text-ink-2 transition-[background-color,transform] hover:bg-tint/12 active:scale-94", mini ? "size-10 text-[13px]" : "size-15 text-[17px]", hot && "bg-rest-a/18 text-rest-ink ring-1 ring-rest-a/45")}>{children}</button>
  );
  return (
    <section aria-label="Timer" className={cn("relative isolate flex flex-col items-center overflow-hidden text-center", mini ? "h-full justify-center gap-1 p-4" : "gap-1.5 rounded-xl px-5 pt-6 pb-6")}>
      {live && <Band rest={rest} className="-z-10" />}
      <p className={cn("font-medium", mini ? "text-[12px]" : "text-[14px]", rest ? "text-rest-ink" : "text-focus-ink")}>{r.eyebrow}</p>
      <h2 className={cn("max-w-full font-semibold tracking-[-.02em] text-balance", mini ? "truncate text-[15px]" : "line-clamp-3 text-[22px] leading-tight")}>{r.title}</h2>
      {live ? <>
        <Clock className={cn("font-light tracking-[-.045em]", mini ? "text-[58px] leading-[1.1]" : "my-1 text-[84px] leading-none", r.paused && "opacity-55")} />
        <p className="text-[14px] text-muted nums">{r.paused ? "Paused" : r.until}</p>
        <div className={cn("flex items-center justify-center", mini ? "mt-2 gap-2.5" : "mt-5 gap-5")}>
          <Small label={`Add 5 minutes${mini ? `  ${keyFor("add5")}` : ""}`} onClick={() => s.run({ do: "add5" })}>+5</Small>
          <button type="button" aria-label={r.paused ? "Resume" : "Pause"} onClick={() => s.run({ do: "toggle" })} className={cn("grid place-items-center rounded-full text-on-accent shadow-[inset_0_1px_0_var(--hilite)] transition-transform active:scale-94", rest ? "fill-rest" : "fill-focus", mini ? "size-12" : "size-19")}><Fill on={!r.paused} size={mini ? 20 : 30} /></button>
          {r.isBreak || r.won ? <Small label="Finish this block" onClick={() => s.run({ do: "skip" })}><SkipForward size={mini ? 16 : 21} /></Small> : <Small label="Done, check it off" hot={r.lastMinute} onClick={() => s.run({ do: "done" })}><Check size={mini ? 18 : 24} strokeWidth={2.4} /></Small>}
        </div>
        {(r.won || r.primary) && r.primary?.cmd.do !== "toggle" && <Actions r={r} size={mini ? "sm" : "lg"} className={cn("justify-center", mini ? "mt-1" : "mt-3 w-full")} />}
      </> : <>
        {(r.summary || r.until || r.next) && <p className={cn("max-w-[42ch] first-letter:uppercase text-pretty text-muted", mini ? "text-[13px]" : "text-[15px]")}>{r.summary || r.until || r.next}</p>}
        <Actions r={r} size={mini ? "sm" : "lg"} className={cn("justify-center", mini ? "mt-2" : "mt-4 w-full")} />
      </>}
    </section>
  );
}
export function RunExtras({ r }: { r: RunView }) {
  const s = useShell();
  return (
    <div className="flex flex-col gap-1 pt-3">
      {r.next && r.next !== r.eyebrow && counting(r) && <p className="truncate px-3 pb-2 text-center text-[15px] text-muted">{r.next}</p>}
      {counting(r) && <div className="grid grid-cols-3 gap-2">
        {([["Restart", RotateCcw, () => s.run({ do: "restartBlock" })], ["Finish block", SkipForward, () => s.run({ do: "skip" })]] as const).map(([label, Icon, run]) => <Button key={label} onClick={run} className="h-12 px-2"><Icon size={16} />{label}</Button>)}
        <Button onClick={s.end} className="h-12 px-2">End</Button>
      </div>}
      <Button look="quiet" className="h-12" onClick={() => s.goToRun(false)}>Show it on the page</Button>
    </div>
  );
}
