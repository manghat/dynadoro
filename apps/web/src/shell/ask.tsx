import { Button } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { useCore, useShell } from "./shell";

/** What the timer is asking about, unless the line is in front of you with its own answers. */
export function useAskAway() {
  const s = useShell(), ask = useCore().ask(), seen = s.ui.use((u) => u.askSeen);
  return seen ? null : ask;
}
/** "Done?", with its answers, for wherever the line isn't. The run may be over or already on the next block. */
export function AskCard({ mini, className }: { mini?: boolean; className?: string }) {
  const s = useShell(), a = useCore().ask(); if (!a) return null;
  return (
    <section aria-label="Is it done?" className={cn("flex flex-col items-center gap-1 rounded-xl bg-tint/4 text-center ring-1 ring-inset ring-line", mini ? "p-2.5" : "px-4 py-4", className)}>
      <h2 className={cn("max-w-full truncate font-semibold", mini ? "text-[13px]" : "text-[17px]")}>{a.title}</h2>
      {!mini && <p className="text-[14px] text-pretty text-muted">{a.question}</p>}
      <div className={cn("flex flex-wrap justify-center gap-2", mini ? "pt-1" : "pt-2.5")}>{a.actions.map((x) => <Button key={x.label} size={mini ? "pill" : "lg"} look={x.primary ? "rest" : "plain"} title={x.title} onClick={() => s.run(x.cmd)} className={mini ? "" : "px-4"}>{x.label}</Button>)}</div>
    </section>
  );
}
/** The same in the top bar: the line's name goes to it, the answers are right there. */
export function AskChip() {
  const s = useShell(), a = useAskAway(); if (!a) return null;
  return (
    <div role="group" aria-label={`${a.title}: ${a.question}`} className="flex h-8 min-w-0 animate-rise items-center gap-0.5 rounded-full bg-raised pr-1 pl-3.5 text-[13px] ring-1 ring-line-hi touch:h-11">
      <button type="button" title="Go to the line" onClick={s.goToAsk} className="flex h-full min-w-0 items-center gap-1.5 pr-1.5 text-ink-2 hover:text-ink"><span className="truncate">{a.title}</span><span className="shrink-0 text-muted">{a.label}</span></button>
      {a.actions.map((x) => <button key={x.label} type="button" title={x.title} onClick={() => s.run(x.cmd)} className={cn("h-6 shrink-0 rounded-full px-2.5 text-[12.5px] font-medium transition-colors touch:h-11", x.primary ? "text-rest-ink hover:bg-rest-a/14" : "text-muted hover:bg-panel-hi hover:text-ink")}>{x.label}</button>)}
    </div>
  );
}
