// The sidebar's list on a wide window: jump box, plans, pinned projects, then folders and pages. One line each, so sixty stay
// readable. Its code comes just after the page's, which is what you opened the app for.
import { dirOf, leafOf, type SideNode } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { Ellipsis, FoldVertical, Maximize2, Plus, Search } from "lucide-react";
import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { AheadRow } from "./ahead-row";
import { isMac, keyFor, pageKey } from "./keys";
import { useCore, useShell } from "./shell";
import { PlanRows } from "./plan-rows";
import { emptySay, shelf, spaced, treeOf, treeRows } from "./side";
import { dragged, pressRow, STEP } from "./side-drag";
import { goHit, jumpFind, jumpKey, make, partsOf, recent as lately, treeKey, type } from "./side-keys";
import { Glyph, MentionBadge, NameField, Num, tipOf, useUnreadMentions } from "./side-row";

const LINE = "group relative flex h-7 items-center gap-2 rounded-sm pr-2 text-[13px] text-ink-2 hover:bg-tint/5 touch:h-11";
const pad = (d: number) => ({ paddingLeft: 7 + d * STEP });

function Acts({ n }: { n: SideNode }) {
  const { side } = useShell(), one = "grid size-5.5 place-items-center rounded-xs text-muted hover:bg-tint/10 hover:text-ink touch:size-10";
  const at = (e: React.MouseEvent) => { e.stopPropagation(); return e.currentTarget.getBoundingClientRect(); };
  return <span className="-mr-1 hidden group-hover:flex touch:flex">
    {n.path && <button type="button" tabIndex={-1} title={`New in ${n.name}`} aria-label={`New in ${n.name}`} onClick={(e) => side.newMenu(at(e), n.path)} className={one}><Plus size={14} /></button>}
    <button type="button" tabIndex={-1} title="More" aria-label={`More for ${n.name}`} onClick={(e) => side.menu(n.id, at(e))} className={one}><Ellipsis size={15} /></button>
  </span>;
}

export function SideList({ here, ahead, children }: { /** the page on screen */ here: string | null; /** Ahead is */ ahead: boolean; children: ReactNode }) {
  const s = useShell(), { side } = s, core = useCore(), unread = useUnreadMentions(), u = side.ui.use((x) => x), scroll = useRef<HTMLDivElement>(null), pinBox = useRef<HTMLDivElement>(null);
  const facts = core.side.facts(), pins = core.side.pins(), numbers = shelf(core), searching = !!u.q.trim(), recent = u.jumping && !searching ? lately(side) : [], listing = searching || !!recent.length;
  const rows = listing ? [] : treeRows(core, u.only), at = rows.findIndex((r) => r.n.id === u.at), folders = core.state.folders ?? [];
  useEffect(() => { scroll.current?.querySelector("[data-at]")?.scrollIntoView({ block: "nearest" }); }, [u.at, u.hi, at, listing]);
  const press = (pin: boolean) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (!(e.target as Element).closest("button, input") || pin) pressRow(e, e.currentTarget, { side, core, pin, pins: () => pinBox.current, scroll: () => scroll.current }); },
    // The caret stays in the page, and a name being written is kept.
    onMouseDown: (e: React.MouseEvent) => { if ((e.target as Element).closest("input")) return; e.preventDefault(); if (side.ui.get().edit) (document.activeElement as HTMLElement | null)?.blur(); },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => { if ((e.target as Element).closest("input")) return; e.preventDefault(); side.menu(e.currentTarget.dataset.n!, new DOMRect(e.clientX, e.clientY, 0, 0)); },
  });
  const click = (n: SideNode) => (e: React.MouseEvent) => {
    if ((e.target as Element).closest("input") || Date.now() - dragged.at < 80) return;
    if (isMac ? e.metaKey : e.ctrlKey) side.add(n.id); else if (e.shiftKey) side.range(n.id);
    else if (n.path) { side.pick(n.id); side.fold(n.path, e.altKey); } else side.open(n.id);
    side.focus();
  };
  const up = u.only ? dirOf(u.only).split("/").filter(Boolean).map((_, i, a) => a.slice(0, i + 1).join("/")) : [], crumb = "rounded-xs px-1 py-0.5 hover:text-ink";
  return <>
    <JumpBox />
    {!listing && <AheadRow on={ahead} />}
    {!listing && <div role="group" aria-label="Plans" className="no-bar mx-2.5 mb-2 max-h-[max(40%,154px)] shrink-0 overflow-y-auto border-b border-line pb-2"><PlanRows here={here} line={cn(LINE, "w-full text-left")} /></div>}
    {/* With nothing pinned it's only there for a drag, over the heading below: the rows mustn't move under the pointer. */}
    {!listing && <div ref={pinBox} role="group" aria-label="Pinned" className={cn("no-bar max-h-[40%] shrink-0 overflow-y-auto border-b border-line data-into:shadow-[0_2px_0_var(--focus-b)]", pins.length ? "mx-2.5 mb-2 pb-2" : "relative z-10 mx-2.5 -mb-7 hidden h-7 bg-panel [.side-pinning_&]:block")}>
      {pins.map((id) => { const i = numbers.indexOf(id); const n = core.side.node(id)!, f = facts(n), tip = tipOf(n, f); return (
        <button key={id} type="button" data-n={id} title={`${n.name} · ${tip}${i < 9 ? `  ${pageKey(i + 1)}` : ""}`} aria-label={`${n.name}, ${tip}`} aria-current={here === id ? "page" : undefined} {...press(true)} onClick={() => { if (Date.now() - dragged.at > 80) s.openPage(id); }} style={pad(0)} className={cn(LINE, "w-full text-left", here === id && "font-semibold text-ink", f.aside && "opacity-50")}>
          <Glyph n={n} f={f} /><span className="min-w-0 flex-1 truncate">{n.name}</span>{unread.has(id) && <MentionBadge />}<Num core={core} n={n} f={f} />
        </button>); })}
      {!pins.length && <p className="px-2 py-1 text-[13px] text-muted">Drop here to keep it at the top</p>}
    </div>}
    {!listing && <div className="flex h-7 shrink-0 items-center gap-0.5 pr-3 pl-4.5 text-[12px] font-medium text-muted">
      <h2 className="min-w-0 flex-1 truncate">{u.only ? <><button type="button" onClick={() => side.showOnly(null)} className={cn(crumb, "-ml-1")}>Pages</button>{up.map((p) => <Fragment key={p}>/<button type="button" onClick={() => side.showOnly(p)} className={crumb}>{leafOf(p)}</button></Fragment>)}/ <span className="font-semibold text-ink">{leafOf(u.only)}</span></> : "Pages"}</h2>
      {!!folders.length && <IconButton small label="Fold or unfold every folder" onClick={side.foldAll}><FoldVertical size={14} /></IconButton>}
      <IconButton small label="The map: every project at once" keys={keyFor("map")} onClick={() => s.setMap(true)}><Maximize2 size={13} /></IconButton>
      <IconButton small label="New page or folder" aria-haspopup="menu" onClick={(e) => side.newMenu(e.currentTarget.getBoundingClientRect())}><Plus size={15} /></IconButton>
    </div>}
    <div ref={scroll} className="no-bar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-4">
      {listing ? <JumpList hits={searching ? jumpFind(core, u.q).hits : recent} /> : <>
        {/* eslint-disable-next-line jsx-a11y/aria-activedescendant-has-tabindex */}
        <div ref={side.tree as React.Ref<HTMLDivElement>} role="tree" aria-label="Pages" aria-multiselectable="true" tabIndex={0} aria-activedescendant={at < 0 ? undefined : `sr${at}`} onKeyDown={(e) => treeKey(s, e)} className="group/tree relative min-h-10 outline-none">
          {rows.map(({ n, d }, i) => {
            const f = facts(n), open = !!n.path && !core.side.isShut(n.path), cur = here === n.id, sel = u.sel.includes(n.id), tip = tipOf(n, f), k = numbers.indexOf(n.id) + 1, holds = !!n.path && !open && here && `${core.doc(here)?.dir}/`.startsWith(`${n.path}/`);
            const mentioned = n.path ? !open && [...unread].some((id) => `${core.doc(id)?.dir}/`.startsWith(`${n.path}/`)) : unread.has(n.id);
            return <Fragment key={n.id}>
              <div id={`sr${i}`} role="treeitem" aria-level={d + 1} aria-selected={sel} aria-expanded={n.path ? open : undefined} aria-current={cur ? "page" : undefined} aria-label={`${n.name}, ${tip}${mentioned ? ", mentioned you" : ""}`} data-n={n.id} data-d={d} data-at={u.at === n.id || undefined} title={`${n.name} · ${tip}${k && k < 10 ? `  ${pageKey(k)}` : ""}`} {...press(false)} onClick={click(n)} onDoubleClick={(e) => { if ((e.target as Element).closest("[data-name]")) side.edit(n.id); }}
                style={{ ...pad(d), backgroundImage: d ? `repeating-linear-gradient(90deg, transparent 0 14px, var(--line) 14px 15px, transparent 15px ${STEP}px)` : undefined, backgroundSize: `${d * STEP}px 100%`, backgroundRepeat: "no-repeat" }}
                className={cn(LINE, "cursor-default select-none data-into:bg-focus-b/16 data-into:ring-1 data-into:ring-focus-b data-into:ring-inset data-moving:opacity-35", n.path && "font-medium text-ink", sel && "group-focus/tree:bg-focus-b/12", sel && !(ahead && u.sel.length < 2) && "bg-tint/5", cur && "bg-panel-hi text-ink", u.at === n.id && "group-focus-visible/tree:ring-1 group-focus-visible/tree:ring-focus-b/60 group-focus-visible/tree:ring-inset", f.aside && !cur && "opacity-50")}>
                <Glyph n={n} f={f} open={open} />
                {u.edit?.id === n.id ? <NameField n={n} /> : <><span data-name className="min-w-0 flex-1 truncate">{n.name}{holds && <span title="The page you’re on is in here" className="ml-2 inline-block size-1.25 rounded-full bg-focus-b align-middle" />}</span>{mentioned && <MentionBadge />}<Num core={core} n={n} f={f} shut={!open} className={f.live ? "" : "group-hover:hidden touch:inline"} /><Acts n={n} /></>}
              </div>
              {open && !treeOf(core, n.path!).length && <p style={{ paddingLeft: 30 + d * STEP }} className="py-1 text-[13px] text-muted">{emptySay(core, n.path!)}</p>}
            </Fragment>;
          })}
          {!rows.length && <p className="px-2 py-1 text-[13px] text-muted">Nothing here yet</p>}
        </div>
        {children}
      </>}
    </div>
  </>;
}

function JumpBox() {
  const s = useShell(), { side } = s, q = side.ui.use((u) => u.q), hi = side.ui.use((u) => u.hi), jumping = side.ui.use((u) => u.jumping);
  return (
    <div className="relative mx-2.5 mb-2 shrink-0"><Search size={14} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
      <input ref={side.jump} role="combobox" aria-expanded={jumping} aria-controls="side-jump" aria-activedescendant={jumping ? `sj${hi}` : undefined} aria-label="Jump to a page, or make one" placeholder="Jump or make a page" value={q} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
        onFocus={() => type(s, side.ui.get().q)} onChange={(e) => type(s, e.target.value)} onKeyDown={(e) => jumpKey(s, e)} onBlur={() => setTimeout(() => { if (side.ui.get().jumping && document.activeElement !== side.jump.current && !side.ui.get().q.trim()) side.endJump(); }, 150)}
        className="peer h-8 w-full rounded-sm bg-tint/5 pr-12 pl-8 text-[13px] ring-1 ring-transparent outline-none ring-inset placeholder:text-muted focus:ring-focus-b/50 touch:h-11" />
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11.5px] font-medium text-muted peer-focus:opacity-0 touch:hidden">{keyFor("jump")}</span></div>
  );
}
/** What the jump box found, or where you were, and a row that makes what you typed. */
function JumpList({ hits }: { hits: SideNode[] }) {
  const s = useShell(), { side } = s, core = useCore(), { q, hi } = side.ui.use((u) => u), typed = q.trim(), facts = core.side.facts(), words = typed.toLowerCase().split(/[\s/]+/).filter(Boolean), parts = partsOf(typed), name = parts.pop() ?? typed, dir = parts.length ? parts.join(" / ") : spaced(side.homeDir());
  const lit = (text: string) => { if (!words.length) return text; const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig"); return text.split(re).map((x, i) => (i % 2 ? <mark key={i} className="bg-transparent font-semibold text-focus-ink">{x}</mark> : x)); };
  const row = (i: number) => ({ id: `sj${i}`, role: "option", "aria-selected": i === hi, "data-at": i === hi || undefined, style: pad(0), onMouseDown: (e: React.MouseEvent) => e.preventDefault(), className: cn(LINE, "cursor-default", i === hi && "bg-focus-b/12 text-ink") });
  return (
    <div id="side-jump" role="listbox" aria-label={typed ? "Found" : "Where you were"}>
      {!typed && <p role="presentation" className="px-2 py-1 text-[12px] font-medium text-muted">Where you were</p>}
      {hits.map((n, i) => { const f = facts(n); return <div key={n.id} {...row(i)} onClick={() => goHit(s, n, true)}><Glyph n={n} f={f} /><span className="min-w-0 flex-1 truncate">{lit(n.name)}{n.dir && <span className="ml-2 text-[12px] text-muted">{spaced(n.dir)}</span>}</span><Num core={core} n={n} f={f} shut /></div>; })}
      {typed && <div {...row(hits.length)} onClick={() => make(s)}><Plus size={15} className="shrink-0 text-muted" /><span className="min-w-0 flex-1 truncate">New project “{name}”{dir && <span className="ml-2 text-[12px] text-muted">in {dir}</span>}</span></div>}
    </div>
  );
}
