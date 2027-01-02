// The menus of the sidebar and the phone's list, and the one question before pages go into folders. Fetched a moment
// after the page, like every menu.
import type { SideNode } from "@dynadoro/core";
import { Dialog } from "@dynadoro/ui/components/base";
import { Button } from "@dynadoro/ui/components/button";
import { Menu, MenuItem, MenuLine } from "@dynadoro/ui/components/menu";
import { useState } from "react";
import { isMac, keyFor } from "./keys";
import { LineItems } from "./line-menu";
import { NewPlan } from "./new-plan";
import { useCore, useShell } from "./shell";
import { isPlan, spaced, treeOf, treeRows, type SideMenuAt } from "./side";
import { useSize, useTouch } from "./size";
import { showSide } from "./use-keys";

/** Over the window, or inside the phone's list: a sheet closes at a press on anything that isn't in it. */
export const SideOver = () => <Over sheet={false} />;
export const SheetOver = () => <Over sheet />;
function Over({ sheet }: { sheet: boolean }) { const s = useShell(), here = s.ui.use((u) => (u.sheet === "pages") === sheet); return here ? <><SideMenu /><FolderAsk /><NewPlan /></> : null; }

function SideMenu() {
  const s = useShell(), m = s.ui.use((u) => u.side), [kept, keep] = useState(m), at = m ?? kept; if (m && m !== kept) keep(m);
  // Once it's closed the keyboard goes to the name being written, the page just made, or back to the list.
  const after = () => document.querySelector<HTMLElement>("[data-side-edit]") ?? (document.activeElement?.matches("input, [contenteditable=true]") ? (document.activeElement as HTMLElement) : at?.line ? document.querySelector<HTMLElement>(".lg-ed [contenteditable=true]") : s.side.tree.current);
  if (!at) return null;
  return <Menu key={at.moving ? "move" : "row"} label={at.line ? "This line" : at.moving ? "Move to" : at.newIn != null ? "New" : "This row"} open={!!m} onOpenChange={(o) => { if (!o) s.ui.set({ side: null }); }} anchor={at.at} align="start" focusAfter={after}>{at.line ? <LineItems {...at.line} at={at.at} /> : at.newIn != null ? <NewItems dir={at.newIn} /> : at.moving ? <MoveItems m={at} /> : <RowItems m={at} />}</Menu>;
}
function NewItems({ dir }: { dir: string }) {
  const s = useShell(), keys = dir === s.side.homeDir();
  return <><MenuItem name="New project" keys={keys ? keyFor("newProject") : undefined} onPick={() => s.newPage("project", undefined, undefined, false, { dir })} /><MenuItem name="New folder" onPick={() => { showSide(s); s.side.newFolder(dir); }} /><MenuItem name="New plan…" keys={keys ? keyFor("newPlan") : undefined} onPick={() => setTimeout(() => s.ui.set({ newPlan: true }), 60)} /></>;
}
/** The next step of each project that isn't planned yet, to one of the lists. */
function PlanItems({ ns }: { ns: SideNode[] }) {
  const { side } = useShell(), core = useCore(), ids = ns.filter((n) => n.doc?.kind === "project").map((n) => n.id), lists = core.state.settings.planFor.slice(0, 9); if (!ids.length || !lists.length) return null;
  return <>{lists.map((x, i) => <MenuItem key={i} name={`Next step to ${core.listDoc(x)?.name || x.name}`} keys={side.mapOn() ? String(i + 1) : undefined} onPick={() => side.planNext(ids, i)} />)}<MenuLine /></>;
}
function RowItems({ m }: { m: SideMenuAt }) {
  const s = useShell(), { side } = s, core = useCore(), touch = useTouch(), desktop = useSize() === "desktop", ns = m.rows.map(side.node).filter((n): n is SideNode => !!n), n = ns[0]; if (!n) return null;
  const move = <MenuItem stay name="Move to…" onPick={() => s.ui.set({ side: { ...m, moving: true } })} />, del = isMac ? "⌫" : "Del";
  if (ns.length > 1) return <><PlanItems ns={ns} />{move}<MenuItem name="Move into a new folder" onPick={() => side.newFolder(n.dir, m.rows)} /><MenuLine /><MenuItem danger name={`Delete ${ns.length} items`} keys={del} onPick={() => side.remove(m.rows)} /></>;
  // A plan isn't moved or pinned: it's at the top while it's in use, or among the others.
  if (isPlan(n)) {
    const top = core.side.plans().top, on = top.some((d) => d.id === n.id), lists = core.state.settings.planFor, fixed = (!!lists[0] && core.listDoc(lists[0])?.id === n.id) || n.name.trim().toLowerCase() === "someday";
    return <>{!fixed && <MenuItem name={on ? "Put away" : "Keep at the top"} sub={on ? "Under Other plans. Nothing is deleted" : undefined} onPick={() => { const at = lists.findIndex((x) => core.listDoc(x)?.id === n.id), kept = lists[at]?.kept; core.dispatch({ do: "keepPlan", docId: n.id, on: !on }); if (on) s.say(`${n.name} is under Other plans now`, { label: "Undo", run: () => core.dispatch({ do: "listPlan", docId: n.id, at, kept }) }); }} />}<MenuItem name="Rename" onPick={() => { s.openPage(n.id); setTimeout(() => { const el = document.querySelector<HTMLInputElement>("[data-page-name]"); el?.focus(); el?.select(); }, 80); }} /><MenuItem danger name="Delete" onPick={() => side.remove([n.id])} /></>;
  }
  const pinned = core.side.pins().includes(n.id), aside = !!n.path && core.side.asides().includes(n.path), like = treeOf(core, n.dir).filter((x) => !x.path === !n.path), i = like.findIndex((x) => x.id === n.id);
  return <>
    {side.mapOn() && n.doc && <><MenuItem name="Open the page" keys="↵" onPick={() => side.open(n.id)} /><MenuLine /></>}<PlanItems ns={ns} />
    {n.path ? <><NewItems dir={n.path} /><MenuLine />{(desktop || side.mapOn()) && <MenuItem name="Show only this" keys={isMac ? "⌘." : "Ctrl+."} onPick={() => side.showOnly(n.path!)} />}<MenuItem name={aside ? "Bring back" : "Set aside"} sub={aside ? undefined : "Dimmed, and left out of the totals"} onPick={() => core.dispatch({ do: "aside", path: n.path!, on: !aside })} /></>
      : <MenuItem name={pinned ? "Unpin" : "Pin to the top"} onPick={() => side.pin(n.id, !pinned)} />}
    {move}{touch && i > 0 && <MenuItem name="Move up" onPick={() => side.nudge(n.id, -1)} />}{touch && i < like.length - 1 && <MenuItem name="Move down" onPick={() => side.nudge(n.id, 1)} />}
    <MenuLine /><MenuItem name="Rename" keys="F2" onPick={() => side.edit(n.id)} /><MenuItem danger name="Delete" keys={del} onPick={() => side.remove([n.id])} />
  </>;
}
/** Every folder they could go in. */
function MoveItems({ m }: { m: SideMenuAt }) {
  const s = useShell(), { side } = s, core = useCore(), ns = m.rows.map(side.node).filter((n): n is SideNode => !!n), there = (dir: string) => ns.every((n) => n.dir === dir);
  const to = treeRows(core, null, true).map((r) => r.n).filter((f) => f.path && !there(f.path) && !ns.some((n) => n.path && `${f.path}/`.startsWith(`${n.path}/`)));
  return <>{!there("") && <MenuItem name="The top level" onPick={() => side.move(m.rows, "")} />}{to.map((f) => <MenuItem key={f.id} name={f.name} sub={f.dir ? `in ${spaced(f.dir)}` : undefined} onPick={() => side.move(m.rows, f.path!)} />)}<MenuItem name="New folder" onPick={() => side.newFolder(ns[0]?.dir ?? "", m.rows)} /></>;
}

function FolderAsk() {
  const s = useShell(), go = s.ui.use((u) => u.folders), close = () => s.ui.set({ folders: null });
  return (
    <Dialog.Root open={!!go} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-60 w-[min(420px,calc(100vw-32px))] -translate-1/2 rounded-xl bg-surface p-6 shadow-pop ring-1 ring-line-hi outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0">
          <Dialog.Title className="text-[18px] font-semibold tracking-[-.02em]">Do you use Dynadoro on a Mac?</Dialog.Title>
          <Dialog.Description className="mt-2 text-pretty text-ink-2">Update it there first, in Settings → Updates. Version 2.10 and older don’t know about folders: they can remove the pages you put in one from your account and move their files to the Trash.</Dialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2"><Button look="quiet" onClick={close}>Not now</Button><Button look="primary" onClick={() => { close(); s.set({ foldersOk: true }); go?.(); }}>My Macs are updated</Button></div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
