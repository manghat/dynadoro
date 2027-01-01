import { cn } from "@dynadoro/ui/lib/utils";
import { keyFor } from "./keys";
import { useCore, useShell } from "./shell";

/** A day line with a deadline on it. */
export const AheadIcon = ({ size = 16 }: { size?: number }) => <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d="M1.5 11h9M11 3v10M11 3.4h4l-1.3 1.9L15 7.2h-4" /></svg>;
/** Ahead, above the pinned pages: with how many things came due. */
export function AheadRow({ on, big }: { on: boolean; big?: boolean }) {
  const s = useShell(); useCore(); s.dates.store.use((x) => x.day); const n = s.dates.came();
  return <button type="button" aria-current={on ? "page" : undefined} title={`Ahead: which days your work fits  ${keyFor("ahead")}`} aria-label={`Ahead${n ? `, ${n} came due` : ""}`} onClick={s.openAhead}
    className={cn("flex items-center gap-2 rounded-sm text-left aria-[current]:bg-panel-hi aria-[current]:text-ink", big ? "min-h-13 w-full gap-3.5 rounded-lg px-2.5 text-[17px] active:bg-panel-hi" : "mx-2.5 mb-1.5 h-7.5 shrink-0 px-2 text-[13px] text-ink-2 hover:bg-tint/5 touch:h-11")}>
    <span className="grid shrink-0 place-items-center text-muted" style={{ width: big ? 22 : 16 }}><AheadIcon size={big ? 21 : 16} /></span><span className="flex-1">Ahead</span>{!!n && <span className={cn("text-focus-ink nums", big ? "text-[15px]" : "text-[12px]")}>{n}</span>}
  </button>;
}
