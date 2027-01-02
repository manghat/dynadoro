// The plans, at the top of the sidebar and of the phone's list: the ones in use, Someday before it has a page, and the rest
// under one quiet row. Which is which is the core's (`side.plans`).
import type { Doc } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { CalendarDays, ChevronRight, Ellipsis } from "lucide-react";
import { useState } from "react";
import { pageKey } from "./keys";
import { useCore, useShell } from "./shell";
import { Glyph, MentionBadge, Num, tipOf, useUnreadMentions } from "./side-row";
import { useTouch } from "./size";

export function PlanRows({ here, line, size = 15 }: { here: string | null; line: string; size?: number }) {
  const s = useShell(), core = useCore(), unread = useUnreadMentions(), touch = useTouch(), [open, set] = useState(false), { top, rest } = core.side.plans(), facts = core.side.facts(), on = open || rest.some((d) => d.id === here), lists = core.state.settings.planFor;
  const menu = (d: Doc, at: DOMRect) => s.ui.set({ side: { at, rows: [d.id] } });
  const row = (d: Doc, i: number, inside?: boolean) => { const n = core.side.node(d.id)!, f = facts(n), tip = tipOf(n, f), mentioned = unread.has(d.id), it = <button key={d.id} type="button" data-n={d.id} title={`${n.name} · ${tip}${i >= 0 && i < 9 && !touch ? `  ${pageKey(i + 1)}` : ""}`} aria-label={`${n.name}, ${tip}${mentioned ? ", mentioned you" : ""}`} aria-current={here === d.id ? "page" : undefined} onClick={() => s.openPage(d.id)}
      onMouseDown={(e) => e.preventDefault()} onContextMenu={(e) => { e.preventDefault(); menu(d, new DOMRect(e.clientX, e.clientY, 0, 0)); }} style={{ paddingLeft: inside ? 21 : 7 }} className={cn(line, here === d.id && "bg-panel-hi font-medium text-ink")}>
      <Glyph n={n} f={f} size={size} /><span className="min-w-0 flex-1 truncate">{n.name}</span>{mentioned && <MentionBadge />}<Num core={core} n={n} f={f} />
    </button>;
    // A finger has no right-click: the row's menu is beside it, as on the rows below.
    return touch ? <div key={d.id} className="flex items-center">{it}<IconButton label={`More for ${n.name}`} aria-haspopup="menu" onClick={(e) => menu(d, e.currentTarget.getBoundingClientRect())} className="text-faint"><Ellipsis size={19} /></IconButton></div> : it; };
  const make = (i: number) => { s.newPage("plan", lists[i]!.name, "", false, {}); const d = core.state.current; s.set({ planFor: lists.map((x, j) => (j === i ? { name: x.name, id: d } : x)) }); };
  return <>
    {top.map((d, i) => row(d, i))}
    {lists.map((x, i) => !core.listDoc(x) && (!i || x.name.trim().toLowerCase() === "someday") && <button key={x.name} type="button" title="Nothing on it yet" onClick={() => make(i)} style={{ paddingLeft: 7 }} className={cn(line, "text-muted")}><CalendarDays size={size} strokeWidth={1.6} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{x.name}</span></button>)}
    {!!rest.length && <button type="button" aria-expanded={on} title="Finished, or not on your lists" onClick={() => set(!on)} style={{ paddingLeft: 7 }} className={cn(line, "text-muted")}><ChevronRight size={size} aria-hidden="true" className={cn("shrink-0 transition-transform", on && "rotate-90")} /><span className="min-w-0 flex-1 truncate">Other plans</span>{!on && rest.some((d) => unread.has(d.id)) && <MentionBadge />}<span className="text-[12px] nums">{rest.length}</span></button>}
    {on && rest.map((d) => row(d, -1, true))}
  </>;
}
