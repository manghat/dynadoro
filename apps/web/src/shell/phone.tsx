import type { Doc } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { MenuItem } from "@dynadoro/ui/components/menu";
import { Ring } from "@dynadoro/ui/components/ring";
import { SwitchRow } from "@dynadoro/ui/components/settings";
import { Sheet } from "@dynadoro/ui/components/sheet";
import { cn } from "@dynadoro/ui/lib/utils";
import { Play, Plus, Settings as Gear } from "lucide-react";
import { useState } from "react";
import { Band, Clock } from "./clock";
import { PageItems, ShareItems } from "./page";
import { pageName } from "./places";
import { counting, Fill, RunCard, RunExtras } from "./run-card";
import { Results, SearchField, useListKeys } from "./search";
import { useCore, useShell } from "./shell";
import { allTags, sideOrder, TagRow, useCurrent } from "./sidebar";
import { command } from "./use-keys";

/** The phone's menu bar: pages, the run (or Start), new. It steps aside for the key row while you type. */
export function ThumbBar({ away }: { away: boolean }) {
  const s = useShell(), core = useCore(), here = useCurrent(), doc = s.page(), r = core.run(), rest = !!r && (r.isBreak || r.won), live = !!r && counting(r);
  const p = doc && core.summary(doc), idle = !r || (r.phase === "done" && r.docId !== doc?.id), can = here.k === "page" && p?.canStart;
  const side = "grid size-14 shrink-0 place-items-center rounded-full bg-raised text-ink-2 shadow-bar ring-1 ring-line-hi transition-transform active:scale-94";
  return (
    <div inert={away} className={cn("fixed inset-x-0 bottom-0 z-30 transition-[transform,opacity] duration-200", away && "translate-y-full opacity-0")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-8 bottom-0 bg-linear-to-t from-page from-55% to-transparent" />
      <nav aria-label="Timer and pages" className="relative flex items-center gap-2.5 px-4 pt-1.5 pb-[calc(max(var(--safe-b),10px)+4px)]">
        <button type="button" aria-label="Pages" onClick={() => s.ui.set({ sheet: "pages" })} className={side}>{p ? <Ring frac={p.frac} live={p.running} size={24} stroke={2.4} /> : null}</button>
        {idle ? (
          <button type="button" onClick={() => (can ? s.start() : here.k === "page" ? s.ledger.current?.focus("end") : s.openPage(core.state.current))} onPointerDown={(e) => e.preventDefault()}
            className={cn("flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-5 text-[17px] font-semibold shadow-bar transition-transform active:scale-98", can ? "fill-focus text-on-accent" : "bg-raised text-ink-2 ring-1 ring-line-hi")}>
            {can ? <><Play size={15} fill="currentColor" strokeWidth={0} />{p.startLabel}</> : here.k === "page" ? (p?.done ? "All done" : "Write a line first") : "Back to the page"}
          </button>
        ) : (
          <div className="relative isolate flex h-14 min-w-0 flex-1 items-center overflow-hidden rounded-full bg-raised shadow-bar ring-1 ring-line-hi">
            {live && <Band rest={rest} className="-z-10" />}
            <button type="button" aria-haspopup="dialog" onClick={() => s.ui.set({ sheet: "run" })} className="flex h-full min-w-0 flex-1 flex-col justify-center rounded-l-full pl-5 text-left leading-tight focus-visible:-outline-offset-3">
              {live ? <Clock className={cn("text-[18px] font-semibold", rest ? "text-rest-ink" : "text-focus-ink", r.paused && "opacity-60")} /> : <span className={cn("text-[13px] font-medium", rest ? "text-rest-ink" : "text-focus-ink")}>{r.phase === "done" ? "Finished" : "Ready when you are"}</span>}
              <span className="truncate text-[13.5px] text-ink-2">{r.title}</span>
            </button>
            <button type="button" aria-label={live ? (r.paused ? "Resume" : "Pause") : r.primary?.label ?? "Show"} onClick={() => (live ? s.run({ do: "toggle" }) : r.primary ? s.run(r.primary.cmd) : s.ui.set({ sheet: "run" }))}
              className={cn("mr-1.5 grid size-11 shrink-0 place-items-center rounded-full transition-transform active:scale-92", live && !r.paused ? "bg-tint/8 text-ink" : `${rest ? "fill-rest" : "fill-focus"} text-on-accent`)}><Fill on={live && !r.paused} size={18} /></button>
          </div>
        )}
        <button type="button" aria-label="New page" onClick={() => s.newPage("plan")} className={side}><Plus size={23} strokeWidth={1.9} /></button>
      </nav>
    </div>
  );
}

export function Sheets({ phone }: { phone: boolean }) {
  const s = useShell(), core = useCore(), sheet = s.ui.use((u) => u.sheet), close = () => s.ui.set({ sheet: null }), r = core.run(), doc = s.page();
  return <>
    <PagesSheet open={sheet === "pages"} onClose={close} />
    <Sheet open={phone && sheet === "run" && !!r} onClose={close} title="Timer" hideTitle>{r && <><RunCard r={r} /><RunExtras r={r} /></>}</Sheet>
    <Sheet open={phone && sheet === "page" && !!doc} onClose={close} title={doc ? pageName(doc) : ""}>{doc && <PageSheet doc={doc} />}</Sheet>
  </>;
}
const Item: typeof MenuItem = ({ name, sub, danger, onPick }) => <button type="button" onClick={onPick} className={cn("flex min-h-13 w-full flex-col justify-center rounded-md px-3 py-2 text-left active:bg-panel-hi", danger && "text-danger")}><span className="font-medium">{name}</span>{sub && <span className="text-[13.5px] text-muted">{sub}</span>}</button>;
function PageSheet({ doc }: { doc: Doc }) {
  const s = useShell(), set = s.core.state.settings, close = () => s.ui.set({ sheet: null });
  return (
    <div className="flex flex-col divide-y divide-line [&>div]:py-1.5">
      <div onClick={close}><ShareItems doc={doc} item={Item} /></div>
      <div className="px-3"><SwitchRow name="Hide done lines" on={set.hideDone} onChange={(on) => s.run({ do: "hideDone", on })} /><SwitchRow name="Focus mode" sub="Dims all but the running step" on={set.focusMode} onChange={(on) => s.run({ do: "focusMode", on })} /></div>
      <div><Item name="Find on this page" onPick={() => { close(); command(s, "find"); }} /><PageItems doc={doc} item={Item} /></div>
    </div>
  );
}
/** Every page, its ring and how far it's come, then tags. Search sits at the thumb, and the list answers as you type. */
function PagesSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const s = useShell(), core = useCore(), here = useCurrent(), [q, setQ] = useState(""), keys = useListKeys(q), docs = sideOrder(core), tags = allTags(core), run = core.run();
  const list = (kind: Doc["kind"], title: string, label: string) => (
    <section aria-label={title} className="pb-3">
      <div className="flex items-center justify-between pl-2.5"><h3 className="label text-[13px]">{title}</h3><IconButton label={label} onClick={() => s.newPage(kind)}><Plus size={20} /></IconButton></div>
      {docs.filter((d) => d.kind === kind).map((d) => { const p = core.summary(d); return (
        <button key={d.id} type="button" aria-current={here.k === "page" && here.id === d.id ? "page" : undefined} onClick={() => s.openPage(d.id)} className="flex min-h-15 w-full items-center gap-3.5 rounded-lg px-2.5 py-2 text-left active:bg-panel-hi aria-[current]:bg-panel-hi">
          <Ring frac={p.frac} size={28} stroke={2.2} live={p.running} /><span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[17px] font-medium">{p.name}</span><span className="truncate text-[14px] text-muted nums">{p.sub}</span></span>
          {p.running && run && counting(run) && <Clock className="text-[15px] font-medium text-focus-ink" />}
        </button>); })}
    </section>
  );
  return (
    <Sheet open={open} onClose={() => { onClose(); setQ(""); }} title="Pages" hideTitle={!!q}
      foot={<div className="flex items-center gap-2"><SearchField q={q} onChange={setQ} onKeyDown={keys.onKeyDown} className="flex-1 bg-tint/5" /><IconButton label="Settings" onClick={() => s.openSettings()} className="size-12"><Gear size={21} strokeWidth={1.7} /></IconButton></div>}>
      {q.trim() ? <div className="min-h-[50dvh] px-2.5 pb-4"><Results q={q} onGo={() => { onClose(); setQ(""); }} /></div> : <>
        {list("plan", "Plans", "New plan")}{list("project", "Projects", "New project")}
        {!!(tags.used.length + tags.spare.length) && <section aria-label="Tags" className="pb-3"><h3 className="label px-2.5 pb-1 text-[13px]">Tags</h3>{[...tags.used, ...tags.spare].map((t) => <TagRow key={t.tag} {...t} big />)}</section>}
      </>}
    </Sheet>
  );
}
