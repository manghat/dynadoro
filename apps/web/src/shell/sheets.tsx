import type { Doc } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import type { MenuItem } from "@dynadoro/ui/components/menu";
import { Ring } from "@dynadoro/ui/components/ring";
import { SwitchRow } from "@dynadoro/ui/components/settings";
import { Sheet } from "@dynadoro/ui/components/sheet";
import { cn } from "@dynadoro/ui/lib/utils";
import { Plus, Settings as Gear } from "lucide-react";
import { useEffect, useState } from "react";
import { AskCard } from "./ask";
import { Clock } from "./clock";
import { PageItems, ShareItems } from "./items";
import { pageName } from "./places";
import { counting, RunCard, RunExtras } from "./run-card";
import { Results, SearchField, useListKeys } from "./search";
import { useCore, useShell } from "./shell";
import { allTags, sideOrder, TagRow, useCurrent } from "./sidebar";
import { useSize } from "./size";
import { command } from "./use-keys";

export function Sheets() {
  const s = useShell(), phone = useSize() === "phone", core = useCore(), sheet = s.ui.use((u) => u.sheet), close = () => s.ui.set({ sheet: null }), r = core.run(), ask = core.ask(), doc = s.page();
  // A sheet with nothing left to show is closed, not only out of sight: keys and Back would still answer to it.
  const empty = (sheet === "run" && !(phone && r)) || (sheet === "page" && !(phone && doc));
  useEffect(() => { if (empty) s.ui.set({ sheet: null }); }, [s, empty]);
  return <>
    <PagesSheet open={sheet === "pages"} onClose={close} />
    <Sheet open={phone && sheet === "run" && !!r} onClose={close} title="Timer" hideTitle>{ask && <AskCard className="mt-1 mb-2" />}{r && <><RunCard r={r} /><RunExtras r={r} /></>}</Sheet>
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
          {p.running && run && counting(run) && <Clock className={cn("text-[15px] font-medium", run.isBreak || run.won ? "text-rest-ink" : "text-focus-ink")} />}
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
