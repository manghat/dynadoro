import { Ring } from "@dynadoro/ui/components/ring";
import { cn } from "@dynadoro/ui/lib/utils";
import { Play, Plus } from "lucide-react";
import { useAskAway } from "./ask";
import { Band, Clock } from "./clock";
import { counting, Fill } from "./run-card";
import { useCore, useShell } from "./shell";
import { useUnreadMentions } from "./side-row";
import { useCurrent } from "./sidebar";

/** The phone's menu bar: pages, the run (or Start), new. It steps aside for the key row while you type. */
export function ThumbBar({ away }: { away: boolean }) {
  const s = useShell(), core = useCore(), unread = useUnreadMentions(), here = useCurrent(), doc = s.page(), r = core.run(), rest = !!r && (r.isBreak || r.won), live = !!r && counting(r), ask = useAskAway();
  const p = doc && core.summary(doc), idle = !r || (r.phase === "done" && r.docId !== doc?.id), can = here.k === "page" && p?.canStart;
  const side = "relative grid size-14 shrink-0 place-items-center rounded-full bg-raised text-ink-2 shadow-bar ring-1 ring-line-hi transition-transform active:scale-94";
  return (
    <div inert={away} className={cn("fixed inset-x-0 bottom-0 z-30 transition-[transform,opacity] duration-200", away && "translate-y-full opacity-0")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-8 bottom-0 bg-linear-to-t from-page from-55% to-transparent" />
      <nav aria-label="Timer and pages" className="relative flex items-center gap-2.5 px-4 pt-1.5 pb-[calc(max(var(--safe-b),10px)+4px)]">
        <button type="button" aria-label={unread.size ? "Pages, new mention" : "Pages"} onClick={() => s.ui.set({ sheet: "pages" })} className={side}>{p ? <Ring frac={p.frac} live={p.running} size={24} stroke={2.4} /> : null}{unread.size > 0 && <span data-mention-badge aria-hidden="true" className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-focus-b ring-2 ring-raised" />}</button>
        {idle && ask ? (
          <button type="button" aria-haspopup="dialog" onClick={() => s.ui.set({ sheet: "run" })} className="flex h-14 min-w-0 flex-1 flex-col justify-center rounded-full bg-raised px-5 text-left leading-tight shadow-bar ring-1 ring-line-hi transition-transform active:scale-98"><span className="text-[13px] font-medium text-rest-ink first-letter:uppercase">{ask.label}</span><span className="truncate text-[13.5px] text-ink-2">{ask.title}</span></button>
        ) : idle ? (
          <button type="button" onClick={() => (can ? s.start() : here.k === "page" ? s.ledger.current?.focus("end") : s.openPage(core.state.current))} onPointerDown={(e) => e.preventDefault()}
            className={cn("flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-5 text-[17px] font-semibold shadow-bar transition-transform active:scale-98", can ? "fill-focus text-on-accent" : "bg-raised text-ink-2 ring-1 ring-line-hi")}>
            {can ? <><Play size={15} fill="currentColor" strokeWidth={0} className="shrink-0" /><span className="truncate">{p.startLabel}</span></> : here.k === "page" ? (p?.done ? "All done" : "Write a line first") : "Back to the page"}
          </button>
        ) : (
          <div className="relative isolate flex h-14 min-w-0 flex-1 items-center overflow-hidden rounded-full bg-raised shadow-bar ring-1 ring-line-hi">
            {live && <Band rest={rest} className="-z-10" />}
            <button type="button" aria-haspopup="dialog" onClick={() => s.ui.set({ sheet: "run" })} className="flex h-full min-w-0 flex-1 flex-col justify-center rounded-l-full pl-5 text-left leading-tight focus-visible:-outline-offset-3">
              {live ? <Clock className={cn("text-[18px] font-semibold", rest ? "text-rest-ink" : "text-focus-ink", r.paused && "opacity-60")} /> : <span className={cn("text-[13px] font-medium", rest ? "text-rest-ink" : "text-focus-ink")}>{r.phase === "done" ? "Finished" : "Ready when you are"}</span>}
              <span className="truncate text-[13.5px] text-ink-2">{ask ? <><span className="font-medium text-rest-ink">{ask.label}</span> {ask.title}</> : r.title}</span>
            </button>
            <button type="button" aria-label={live ? (r.paused ? "Resume" : "Pause") : r.primary?.label ?? "Show"} onClick={() => (live ? s.run({ do: "toggle" }) : r.primary ? s.run(r.primary.cmd) : s.ui.set({ sheet: "run" }))}
              className={cn("mr-1.5 grid size-11 shrink-0 place-items-center rounded-full transition-transform active:scale-92", live && !r.paused ? "bg-tint/8 text-ink" : `${rest ? "fill-rest" : "fill-focus"} text-on-accent`)}><Fill on={live && !r.paused} size={18} /></button>
          </div>
        )}
        <button type="button" aria-label="New page" aria-haspopup="menu" onClick={(e) => s.side.newMenu(e.currentTarget.getBoundingClientRect())} className={side}><Plus size={23} strokeWidth={1.9} /></button>
      </nav>
    </div>
  );
}
