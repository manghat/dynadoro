import type { Core } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { PanelLeft, Plus, Settings as Gear } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { AheadIcon } from "./ahead-row";
import { keyFor, pageKey } from "./keys";
import { useCore, useShell } from "./shell";
import { later } from "./later";
import { shelf } from "./side";
import { Glyph, tipOf, useUnreadMentions } from "./side-row";
import { size } from "./size";
import { TryList } from "./try-list";
import { toggleSide } from "./use-keys";

/** Tags in use, then the starter ones not used yet (count 0), so they can be found before they're needed. */
export function allTags(core: Core) {
  const all = core.tags();
  return { used: all.filter((t) => t.count), spare: all.filter((t) => !t.count) };
}
export function useCurrent() {
  const s = useShell(); s.ui.use((u) => u.places);
  return s.place();
}

export function TagRow({ tag, count, hint, on, big }: { tag: string; count: number; hint?: string; on?: boolean; big?: boolean }) {
  const s = useShell(), depth = tag.split("/").length - 1;
  return (
    <button type="button" data-t={tag} title={hint ? `#${tag} · ${hint}` : `#${tag}`} aria-current={on ? "page" : undefined} onClick={() => s.openTag(tag)} style={{ paddingLeft: 10 + depth * 14 }}
      className={cn("group flex w-full items-center justify-between gap-2 rounded-md py-1.5 pr-2.5 text-left text-[13px] transition-colors hover:bg-panel aria-[current]:bg-panel-hi", big && "min-h-11 text-[16px]")}>
      <span className={cn("truncate", depth ? "text-ink-2" : count ? "text-tag" : "text-muted group-hover:text-tag")}>{depth ? "" : "#"}{tag.split("/").at(-1)}</span>
      <span className="text-[11.5px] text-faint nums">{count || ""}</span>
    </button>
  );
}

const List = later(() => import("./tree").then((m) => m.SideList)); if (size() === "desktop") void List.fetch();
/** The list, once its code is here. Until then its place is kept, and nothing else waits for it. */
function SideList(props: { here: string | null; ahead: boolean; children: ReactNode }) {
  const [, came] = useState(0), C = List.get();
  useEffect(() => {
    if (List.get()) return; let here = true, again = 0;
    const get = () => void List.fetch().then((ok) => { if (!here) return; if (ok) came(1); else again = window.setTimeout(get, 3000); }); get();
    return () => { here = false; clearTimeout(again); };
  }, []);
  return C ? <C {...props} /> : <div className="flex-1" />;
}

export function Sidebar({ rail }: { rail: boolean }) {
  const s = useShell(), core = useCore(), unread = useUnreadMentions(), here = useCurrent(), tags = allTags(core), settings = here.k === "settings", page = here.k === "page" ? here.id : null;
  if (rail) {
    // Folded: only the pages you keep at hand, the one you're on, any with an unread mention, and the one running.
    const pins = shelf(core), run = core.run(), facts = core.side.facts(), ids = [...new Set([...pins, ...unread, core.state.current, ...(run && run.phase !== "done" ? [run.docId] : [])])];
    return (
      <nav aria-label="Pages" className="fixed inset-y-0 left-0 z-20 flex w-15 flex-col items-center border-r border-line pt-[calc(var(--safe-t)+11px)] pb-3">
        <IconButton label="Show the sidebar" keys={keyFor("side")} onClick={() => toggleSide(s)}><PanelLeft size={18} strokeWidth={1.7} /></IconButton>
        <IconButton label="Ahead" keys={keyFor("ahead")} aria-current={here.k === "ahead" ? "page" : undefined} onClick={s.openAhead} className="mt-2 aria-[current]:text-focus-ink"><AheadIcon size={19} /></IconButton>
        <div className="no-bar mt-1 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto p-1">
          {ids.map((id) => { const n = core.side.node(id); if (!n) return null; const f = facts(n), tip = tipOf(n, f), k = pins.indexOf(id) + 1, mentioned = unread.has(id); return (
            <button key={id} type="button" data-n={id} title={`${n.name} · ${tip}${mentioned ? " · Mentioned you" : ""}${k && k < 10 ? `  ${pageKey(k)}` : ""}`} aria-label={`${n.name}, ${tip}${mentioned ? ", mentioned you" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => s.openPage(id)} className="relative grid size-10 shrink-0 place-items-center rounded-md transition-colors hover:bg-panel-hi aria-[current]:bg-panel-hi aria-[current]:ring-1 aria-[current]:ring-inset aria-[current]:ring-line-hi touch:size-11"><Glyph n={n} f={f} size={20} />{mentioned && <span data-mention-badge aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-focus-b ring-2 ring-page" />}</button>); })}
          <IconButton label="New page or folder" aria-haspopup="menu" onClick={(e) => s.side.newMenu(e.currentTarget.getBoundingClientRect())} className="mt-1"><Plus size={17} /></IconButton>
        </div>
        <IconButton label="Settings" keys={keyFor("settings")} aria-current={settings ? "page" : undefined} onClick={() => (settings ? s.closePlace() : s.openSettings())} className="aria-[current]:text-focus-ink"><Gear size={17} strokeWidth={1.7} /></IconButton>
      </nav>
    );
  }
  return (
    <nav aria-label="Pages" className="fixed inset-y-0 left-0 z-20 flex w-66 flex-col border-r border-line bg-panel pt-[var(--safe-t)]">
      <div className="flex h-14 shrink-0 items-center justify-between pr-2.5 pl-5"><Brand /><IconButton label="Hide the sidebar" keys={keyFor("side")} onClick={() => toggleSide(s)}><PanelLeft size={18} strokeWidth={1.7} /></IconButton></div>
      <SideList here={page} ahead={here.k === "ahead"}>
        {(!!tags.used.length || !!tags.spare.length) && <>
          <div className="mt-3 flex h-7 items-center justify-between pl-2"><h2 className="text-[12px] font-medium text-muted">Tags</h2>{!!tags.spare.length && <button type="button" title="Hide the suggested tags you haven’t used. Settings brings them back" onClick={() => s.set({ tagStarters: false })} className="rounded-xs px-1.5 py-1 text-[11.5px] text-muted hover:text-ink">Hide</button>}</div>
          {[...tags.used, ...tags.spare].map((t) => <TagRow key={t.tag} {...t} on={here.k === "tag" && here.tag === t.tag} />)}
        </>}
      </SideList>
      <TryList />
      <div className="shrink-0 border-t border-line p-2.5">
        <button type="button" title={`Settings  ${keyFor("settings")}`} aria-current={settings ? "page" : undefined} onClick={() => (settings ? s.closePlace() : s.openSettings())} className="flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted transition-colors hover:bg-tint/5 hover:text-ink aria-[current]:text-ink touch:min-h-11 [&[aria-current]>svg]:text-focus-ink"><Gear size={17} strokeWidth={1.7} className="mx-0.5" />Settings</button>
      </div>
    </nav>
  );
}
export const Brand = () => (
  <span className="flex items-center gap-2.5 font-round text-[16.5px] font-semibold tracking-[-.02em]">
    <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true"><path d="M9 2.4a6.6 6.6 0 1 1-6.3 4.6" fill="none" stroke="var(--focus-b)" strokeWidth="3.4" strokeLinecap="round" /><path d="M9 2.4a6.6 6.6 0 0 1 6.6 6.6" fill="none" stroke="var(--focus-a)" strokeWidth="3.4" strokeLinecap="round" /></svg>dynadoro
  </span>
);
