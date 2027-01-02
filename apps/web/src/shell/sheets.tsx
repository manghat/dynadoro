import type { Doc, SideNode } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import type { MenuItem } from "@dynadoro/ui/components/menu";
import { SwitchRow } from "@dynadoro/ui/components/settings";
import { Sheet } from "@dynadoro/ui/components/sheet";
import { cn } from "@dynadoro/ui/lib/utils";
import { Ellipsis, FoldVertical, Plus, Settings as Gear } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { AheadRow } from "./ahead-row";
import { AskCard } from "./ask";
import { PageItems, ShareItems } from "./items";
import { pageName } from "./places";
import { RunCard, RunExtras } from "./run-card";
import { Results, SearchField, useListKeys } from "./search";
import { useCore, useShell } from "./shell";
import { PlanRows } from "./plan-rows";
import { emptySay, treeOf, treeRows } from "./side";
import { SheetOver } from "./side-menu";
import { allTags, TagRow, useCurrent } from "./sidebar";
import { useSize } from "./size";
import { Glyph, MentionBadge, NameField, Num, tipOf, useUnreadMentions } from "./side-row";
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
/** Pinned pages, then every folder and page, then tags. Search sits at the thumb, and the list answers as you type. */
function PagesSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const s = useShell(), { side } = s, core = useCore(), unread = useUnreadMentions(), here = useCurrent(), [q, setQ] = useState(""), keys = useListKeys(q), tags = allTags(core), edit = side.ui.use((u) => u.edit), facts = core.side.facts(), pins = core.side.pins();
  const row = (n: SideNode, d: number, pin?: boolean) => {
    const f = facts(n), shown = !!n.path && !core.side.isShut(n.path), cur = here.k === "page" && here.id === n.id, holds = !!n.path && !shown && here.k === "page" && `${core.doc(here.id)?.dir}/`.startsWith(`${n.path}/`);
    const mentioned = n.path ? !shown && [...unread].some((id) => `${core.doc(id)?.dir}/`.startsWith(`${n.path}/`)) : unread.has(n.id);
    return <div key={n.id} style={{ paddingLeft: d * 18 }} className={cn("flex items-center rounded-lg", cur && !pin && "bg-panel-hi", f.aside && !cur && "opacity-50")}>
      {edit?.id === n.id && !pin ? <div className="flex h-13 flex-1 items-center gap-3.5 px-2.5"><Glyph n={n} f={f} open={shown} size={22} /><NameField n={n} className="h-10 text-[17px]" /></div>
        : <button type="button" data-n={n.id} aria-current={cur ? "page" : undefined} aria-expanded={n.path ? shown : undefined} aria-label={`${n.name}, ${tipOf(n, f)}${mentioned ? ", mentioned you" : ""}`} onClick={() => (n.path ? side.fold(n.path) : s.openPage(n.id))} className="flex min-h-13 min-w-0 flex-1 items-center gap-3.5 rounded-lg py-2 pr-1 pl-2.5 text-left active:bg-panel-hi">
          <Glyph n={n} f={f} open={shown} size={22} /><span className={cn("min-w-0 flex-1 truncate text-[17px]", (n.path || cur) && "font-medium")}>{n.name}{holds && <span className="ml-2 inline-block size-1.5 rounded-full bg-focus-b align-middle" />}</span>{mentioned && <MentionBadge className="h-5 px-2 text-[12px]" />}<Num core={core} n={n} f={f} shut={!shown} className="text-[15px]" />
        </button>}
      {!pin && <IconButton label={`More for ${n.name}`} aria-haspopup="menu" onClick={(e) => { side.pick(n.id); side.menu(n.id, e.currentTarget.getBoundingClientRect()); }} className="text-faint"><Ellipsis size={19} /></IconButton>}
    </div>;
  };
  const head = "label text-[13px]";
  return (
    <Sheet open={open} onClose={() => { onClose(); setQ(""); }} title="Pages" hideTitle={!!q}
      foot={<div className="flex items-center gap-2"><SearchField q={q} onChange={setQ} onKeyDown={keys.onKeyDown} className="flex-1 bg-tint/5" /><IconButton label="Settings" onClick={() => s.openSettings()} className="size-12"><Gear size={21} strokeWidth={1.7} /></IconButton></div>}>
      {q.trim() ? <div className="min-h-[50dvh] px-2.5 pb-4"><Results q={q} onGo={() => { onClose(); setQ(""); }} /></div> : <>
        <div className="pb-2"><AheadRow on={here.k === "ahead"} big /></div>
        <section aria-label="Plans" className="pb-3"><PlanRows here={here.k === "page" ? here.id : null} size={22} line="flex min-h-13 w-full items-center gap-3.5 rounded-lg px-2.5 py-2 text-left text-[17px]" /></section>
        {!!pins.length && <section aria-label="Pinned" className="pb-3"><h3 className={cn(head, "px-2.5 pb-1")}>Pinned</h3>{pins.map((id) => row(core.side.node(id)!, 0, true))}</section>}
        <section aria-label="Folders and pages" className="pb-3">
          <div className="flex items-center pl-2.5"><h3 className={cn(head, "flex-1")}>All pages</h3>{!!core.state.folders?.length && <IconButton label="Fold or unfold every folder" onClick={side.foldAll}><FoldVertical size={18} /></IconButton>}<IconButton label="New page or folder" aria-haspopup="menu" onClick={(e) => side.newMenu(e.currentTarget.getBoundingClientRect())}><Plus size={20} /></IconButton></div>
          {treeRows(core, null).map(({ n, d }) => <Fragment key={n.id}>{row(n, d)}{n.path && !core.side.isShut(n.path) && !treeOf(core, n.path).length && <p style={{ paddingLeft: 46 + d * 18 }} className="pb-2 text-[15px] text-muted">{core.side.children(n.path).length ? emptySay(core, n.path) : "Empty"}</p>}</Fragment>)}
        </section>
        {!!(tags.used.length + tags.spare.length) && <section aria-label="Tags" className="pb-3"><h3 className={cn(head, "px-2.5 pb-1")}>Tags</h3>{[...tags.used, ...tags.spare].map((t) => <TagRow key={t.tag} {...t} big />)}</section>}
      </>}
      <SheetOver />
    </Sheet>
  );
}
