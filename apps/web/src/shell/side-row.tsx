// What a row of the sidebar shows besides its name, and the field for renaming it: shared by the wide window's list
// (tree.tsx), the rail (sidebar.tsx) and the phone's sheet (sheets.tsx).
import { fmtDur, type Core, type SideFacts, type SideNode } from "@dynadoro/core";
import { Ring } from "@dynadoro/ui/components/ring";
import { cn } from "@dynadoro/ui/lib/utils";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Clock } from "./clock";
import { counting } from "./run-card";
import { useShell } from "./shell";

const NOOP_SUB = () => () => {};
const EMPTY_UNREAD: ReadonlySet<string> = new Set();
export function useUnreadMentions(): ReadonlySet<string> {
  const { platform } = useShell();
  return useSyncExternalStore(platform.mentions?.subscribe ?? NOOP_SUB, () => platform.mentions?.unread() ?? EMPTY_UNREAD);
}
export function MentionBadge({ className }: { className?: string }) {
  return (
    <span data-mention-badge title="Mentioned you" aria-label="Mentioned you"
      className={cn("inline-flex h-4 shrink-0 items-center justify-center rounded-full bg-focus-b/18 px-1.5 text-[10.5px] leading-none font-semibold text-focus-ink", className)}>
      @
    </span>
  );
}
const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const tipOf = (n: SideNode, f: SideFacts) => (n.doc?.kind === "plan" ? (f.mins ? fmtDur(f.mins) : "Empty") : `${f.projects ? `${many(f.projects, "project")}, ` : ""}${f.left ? `${many(f.left, "pomodoro")} left` : f.done ? "all done" : "nothing estimated yet"}`);
export function Glyph({ n, f, open, size = 15 }: { n: SideNode; f: SideFacts; open?: boolean; size?: number }) {
  if (n.path) return <ChevronRight size={size} strokeWidth={2} aria-hidden="true" className={cn("shrink-0 text-muted transition-transform", open && "rotate-90")} />;
  if (n.doc!.kind === "project") return <Ring frac={f.frac} live={f.live} size={size} stroke={2.6} />;
  return <span aria-hidden="true" className="relative grid shrink-0 place-items-center text-muted" style={{ width: size, height: size }}><svg viewBox="0 0 14 14" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="1.5" y="2" width="11" height="10.5" rx="2.6" /><path d="M1.5 5.4h11" /></svg>{f.live && <span className="absolute top-[52%] size-[32%] animate-dot rounded-full bg-focus-b" />}</span>;
}
/** A plan's minutes, pomodoros left, or the clock while it's counting there. */
export function Num({ core, n, f, shut, className }: { core: Core; n: SideNode; f: SideFacts; shut?: boolean; className?: string }) {
  const r = f.live && (n.doc || shut) ? core.run() : null;
  if (r && counting(r)) return <Clock className={cn("shrink-0 text-[12px] font-semibold", r.isBreak || r.won ? "text-rest-ink" : "text-focus-ink", className)} />;
  return <span className={cn("shrink-0 text-[12px] text-muted nums", f.done && "text-rest-ink", className)}>{f.mins ? fmtDur(f.mins) : f.left || (f.done ? "✓" : "")}</span>;
}
export function NameField({ n, className }: { n: SideNode; className?: string }) {
  const { side } = useShell(), el = useRef<HTMLInputElement>(null);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  return <input ref={el} data-side-edit aria-label="Name" defaultValue={n.name} maxLength={60} spellCheck={false} autoComplete="off" enterKeyHint="done" onBlur={(e) => side.endEdit(n.id, e.target.value)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
    onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") { e.preventDefault(); side.endEdit(n.id, e.currentTarget.value); side.focus(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); side.endEdit(n.id, null); side.focus(); } }}
    className={cn("-ml-1.5 h-5.5 min-w-0 flex-1 rounded-xs bg-page px-1.5 text-ink ring-1 ring-focus-b/50 outline-none ring-inset", className)} />;
}
