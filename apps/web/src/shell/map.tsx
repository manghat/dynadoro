// The map: the sidebar's tree pulled wide, with each project's next step, when it's planned, when it was last touched and what's
// left, beside the lists you plan on (docs/PRODUCT.md, "Folders and the map"). It's a look, not a place: the shell puts it away
// when you go anywhere. What it says and planning from it are the core's (`side.map`, `planNext`, `planStep`).
import { dirOf, fmtDur, leafOf, type MapProject, type SideNode } from "@dynadoro/core";
import { Button } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { ChevronRight, Ellipsis, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { Clock } from "./clock";
import { isMac } from "./keys";
import { useCore, useShell } from "./shell";
import { emptySay, parents, treeOf } from "./side";
import { dragged, pressRow, STEP, type Carried } from "./side-drag";
import { treeKey } from "./side-keys";
import { Glyph, NameField, Num, tipOf } from "./side-row";

const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const COLS = "grid grid-cols-[minmax(170px,1.1fr)_minmax(0,1fr)_88px_76px_150px] items-center gap-3.5 px-2 max-[1079px]:grid-cols-[minmax(140px,1fr)_minmax(0,1fr)_80px_84px]";
const SHOWS = [["all", "Everything"], ["free", "Nothing planned"], ["quiet", "Gone quiet"]] as const;
const NONE = { all: "Nothing here yet", free: "Every project has something planned.", quiet: "Nothing has gone quiet. Every project was touched in the last two weeks." };
const dim = "truncate text-[13px] text-muted", late = `${dim} max-[1079px]:hidden`;

export function MapView() {
  const s = useShell(), { side } = s, core = useCore(), u = side.ui.use((x) => x), scroll = useRef<HTMLDivElement>(null), [, minute] = useState(0);
  const m = core.side.map(u.only ?? ""), facts = core.side.facts(), rows = side.rows(), at = rows.findIndex((r) => r.n.id === u.at), first = m.days[0]?.name, can = [...m.projects].filter(([, p]) => p.steps.length).map(([id]) => id), all = can.every((id) => u.steps.includes(id));
  useEffect(() => { side.focus(); const t = setInterval(() => minute((n) => n + 1), 30_000); return () => clearInterval(t); }, [side]); // "done by" moves on
  useEffect(() => { scroll.current?.querySelector("[data-at]")?.scrollIntoView({ block: "nearest" }); }, [u.at, at]);

  const press = (carry?: Carried) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (!(e.target as Element).closest("button:not([data-go]), input")) pressRow(e, e.currentTarget, { side, core, pin: false, pins: () => null, scroll: () => scroll.current, carry }); },
    onMouseDown: (e: React.MouseEvent) => { if ((e.target as Element).closest("input")) return; e.preventDefault(); if (side.ui.get().edit) (document.activeElement as HTMLElement | null)?.blur(); },
  });
  const settled = () => Date.now() - dragged.at > 80;
  const click = (n: SideNode, p?: MapProject) => (e: React.MouseEvent) => {
    if ((e.target as Element).closest("input, button") || !settled()) return;
    if (isMac ? e.metaKey : e.ctrlKey) side.add(n.id); else if (e.shiftKey) side.range(n.id);
    else { side.pick(n.id); if (n.path) side.fold(n.path, e.altKey); else if (p?.steps.length) side.showSteps(n.id); else return side.open(n.id); }
    side.focus();
  };
  const go = (docId: string, line: number) => { if (settled()) s.openPage(docId, { line, glow: true }); };
  const up = u.only ? parents(dirOf(u.only)) : [], crumb = "rounded-xs hover:text-ink";

  return (
    <section aria-label="Map" className="grid h-[calc(100dvh-var(--bar-top))] grid-cols-[minmax(0,1fr)_300px] gap-x-7.5 px-5 pt-1 max-[1079px]:grid-cols-[minmax(0,1fr)_240px] max-[1079px]:gap-x-4.5">
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-2 pb-4.5">
          <div className="min-w-60 flex-1">
            {u.only && <p className="text-[13px] text-muted"><button type="button" onClick={() => side.showOnly(null)} className={crumb}>Pages</button>{up.map((p) => <Fragment key={p}> / <button type="button" onClick={() => side.showOnly(p)} className={crumb}>{leafOf(p)}</button></Fragment>)} / <b className="font-semibold text-ink">{leafOf(u.only)}</b></p>}
            <h1 className="text-[20px] leading-snug font-semibold tracking-[-.025em] text-balance">{m.left ? `${many(m.left, "pomodoro")} left in ${many(m.open, "project")}` : "Nothing left to do"}</h1>
            <p className="text-[13px] text-muted">{m.left ? `${fmtDur(m.focus)} of focus. ` : ""}{m.planned ? `${many(m.planned, "pomodoro")} planned for ${first}.` : first ? `Nothing is planned for ${first} yet.` : ""}</p>
          </div>
          <div role="group" aria-label="Show" className="flex shrink-0 rounded-md bg-tint/5 p-0.5 text-[13px]">{SHOWS.map(([v, l]) => <button key={v} type="button" aria-pressed={u.show === v} onClick={() => side.ui.set({ show: v })} className="rounded-sm px-2.5 py-1.25 whitespace-nowrap text-muted hover:text-ink aria-pressed:bg-tint/10 aria-pressed:text-ink touch:min-h-11">{l}</button>)}</div>
          <Button title="Back to the page  Esc" onClick={() => s.setMap(false)}>Done</Button>
        </div>
        <div className={cn(COLS, "border-b border-line pb-1.75 text-[12px] whitespace-nowrap text-muted")}>
          <span>Project{!!can.length && <button type="button" onClick={() => side.allSteps(can, !all)} className="ml-3 text-focus-ink hover:text-ink">{all ? "Hide all steps" : "Show all steps"}</button>}</span><span>Next step</span><span>Planned</span><span className="max-[1079px]:hidden">Touched</span><span className="text-right">Pomodoros left</span>
        </div>
        <div ref={scroll} className="no-bar min-h-0 flex-1 overflow-y-auto overscroll-contain pt-1.5 pb-5">
          {/* eslint-disable-next-line jsx-a11y/aria-activedescendant-has-tabindex */}
          <div ref={side.tree as React.Ref<HTMLDivElement>} role="tree" aria-label="Every project" aria-multiselectable="true" tabIndex={0} aria-activedescendant={at < 0 ? undefined : `mr${at}`} onKeyDown={(e) => treeKey(s, e)} className="group/tree relative min-h-10 outline-none">
            {rows.map(({ n, d }, i) => {
              const f = facts(n), p = n.doc ? m.projects.get(n.id) : undefined, open = n.path ? u.show !== "all" || !core.side.isShut(n.path) : !!p?.steps.length && u.steps.includes(n.id), sel = u.sel.includes(n.id), next = p?.steps[0];
              return <Fragment key={n.id}>
                <div id={`mr${i}`} role="treeitem" aria-level={d + 1} aria-selected={sel} aria-expanded={n.path || p?.steps.length ? open : undefined} aria-label={`${n.name}, ${tipOf(n, f)}`} data-n={n.id} data-d={d} data-at={u.at === n.id || undefined} {...press()} onClick={click(n, p)}
                  onDoubleClick={(e) => { if (!(e.target as Element).closest("[data-name]")) return; if (n.doc) side.open(n.id); else side.edit(n.id); }} onContextMenu={(e) => { if ((e.target as Element).closest("input")) return; e.preventDefault(); side.menu(n.id, new DOMRect(e.clientX, e.clientY, 0, 0)); }}
                  className={cn(COLS, "group h-8 cursor-default rounded-sm text-[13px] text-ink-2 select-none hover:bg-tint/5 touch:h-11 data-into:bg-focus-b/16 data-into:ring-1 data-into:ring-focus-b data-into:ring-inset data-moving:opacity-35", n.path && "font-medium text-ink", sel && "bg-tint/5 group-focus/tree:bg-focus-b/12", u.at === n.id && "group-focus-visible/tree:ring-1 group-focus-visible/tree:ring-focus-b/60 group-focus-visible/tree:ring-inset", f.aside && "opacity-50")}>
                  <span style={{ paddingLeft: d * STEP }} className="flex min-w-0 items-center gap-1.75">
                    {!n.path && <ChevronRight size={13} strokeWidth={2} aria-hidden="true" className={cn("-mr-0.5 shrink-0 text-faint transition-transform group-hover:text-ink", open && "rotate-90", !p?.steps.length && "invisible")} />}
                    <Glyph n={n} f={f} open={open} />
                    {u.edit?.id === n.id ? <NameField n={n} /> : <span data-name title={n.name} className="min-w-0 flex-1 truncate">{n.name}</span>}
                    <span className="hidden shrink-0 items-center group-hover:flex touch:flex">
                      {n.doc && <button type="button" tabIndex={-1} title="Open the page  ↵" onClick={() => side.open(n.id)} className="h-5.5 rounded-xs px-1.75 text-[12px] font-medium text-muted hover:bg-tint/10 hover:text-ink touch:h-10">Open</button>}
                      <button type="button" tabIndex={-1} title="More" aria-label={`More for ${n.name}`} onClick={(e) => side.menu(n.id, e.currentTarget.getBoundingClientRect())} className="grid size-5.5 place-items-center rounded-xs text-muted hover:bg-tint/10 hover:text-ink touch:size-10"><Ellipsis size={15} /></button>
                    </span>
                  </span>
                  <span data-next className={cn(dim, next && "text-ink-2")}>{p ? (next ? <>{next.title}{p.steps.length > 1 && <small className="ml-1.75 text-[12px] text-muted">+{p.steps.length - 1}</small>}</> : p.sized ? "Done" : "Nothing written yet") : n.path && core.side.asides().includes(n.path) ? "Set aside" : ""}</span>
                  <span data-list className={cn(dim, "text-focus-ink")}>{p?.list}</span>
                  <span className={cn(late, p?.old && "text-over")}>{p?.touched}</span>
                  <span className="flex items-center justify-end gap-2.5">
                    {p && <span aria-hidden="true" className="flex flex-1 justify-end"><i style={{ width: `${p.bar}%` }} className="flex h-1.5 overflow-hidden rounded-full bg-tint/15"><b style={{ width: `${p.planned}%` }} className="h-full bg-focus-b" /></i></span>}
                    <Num core={core} n={n} f={f} shut={!open} className="min-w-6.5 text-right" />
                  </span>
                </div>
                {n.path && open && !treeOf(core, n.path).length && <p style={{ paddingLeft: 31 + d * STEP }} className="py-1 text-[13px] text-muted">{emptySay(core, n.path)}</p>}
                {!n.path && open && p!.steps.map((l) => (
                  <div key={l.line} role="none" {...press({ docId: n.id, line: l.line, list: -1, name: l.title })} className={cn(COLS, "h-8 rounded-sm text-[13px] text-ink-2 hover:bg-tint/5 touch:h-11")}>
                    <button type="button" data-go tabIndex={-1} title="Go to it" onClick={() => go(n.id, l.line)} style={{ paddingLeft: 21 + (d + 1) * STEP }} className="flex h-full min-w-0 items-center gap-2.5 text-left hover:text-ink"><span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-faint" /><span className="truncate">{l.title}</span></button>
                    <span className={dim}>{l.path}</span><span className={cn(dim, "text-focus-ink")}>{l.list}</span><span className="max-[1079px]:hidden" /><span className="text-right text-[12px] text-muted nums">{l.left}</span>
                  </div>))}
              </Fragment>;
            })}
            {!rows.length && <p className="px-2 py-1 text-[13px] text-muted">{NONE[u.show]}</p>}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Lists" className="no-bar flex min-h-0 flex-col gap-2.5 overflow-y-auto overscroll-contain pt-0.5 pb-5">
        {m.days.map((d, i) => (
          <section key={d.docId ?? d.name} data-day={i} data-name={d.name} aria-label={d.name} className="shrink-0 rounded-lg bg-tint/4 pt-3 pr-2 pb-2.5 pl-3.5 ring-inset data-into:bg-focus-b/10 data-into:ring-[1.5px] data-into:ring-focus-b/60">
            <header className="mb-1 flex items-baseline gap-2 pr-1.5 text-[15.5px] font-semibold tracking-[-.015em]">
              {d.docId ? <button type="button" title={`Open ${d.name}`} onClick={() => s.openPage(d.docId!)} className="truncate hover:text-focus-ink">{d.name}</button> : <span className="truncate">{d.name}</span>}
              <span className="ml-auto shrink-0 text-[12.5px] font-normal tracking-normal text-muted nums">{d.mins ? `${fmtDur(d.mins)}${d.doneBy ? `, done by ${d.doneBy}` : ""}` : ""}</span>
            </header>
            {d.rows.map((l) => (
              <div key={l.line} data-line={l.line} {...press({ docId: d.docId!, line: l.line, list: i, name: l.title })} className="group relative flex min-h-7.5 items-center gap-2 pr-1.5 text-[13px] touch:min-h-11">
                <button type="button" data-go title="Go to it" onClick={() => go(d.docId!, l.line)} className={cn("min-w-0 flex-1 py-1 text-left leading-snug wrap-anywhere hover:text-focus-ink", l.isBreak && "text-rest-ink")}>{l.title}{l.from && <small className="block text-[12px] text-muted">{l.from}</small>}</button>
                {l.live ? <Clock className="font-semibold text-focus-ink" /> : <span className={cn("text-ink-2 nums", l.step && "group-focus-within:invisible group-hover:invisible touch:visible")}>{l.mins ? fmtDur(l.mins) : ""}</span>}
                {l.step && !l.live && <button type="button" title={`Take it off ${d.name}`} aria-label={`Take ${l.title} off ${d.name}`} onClick={() => side.planStep(l.step!.docId, l.step!.line, -1)} className="absolute right-0.5 grid size-5 place-items-center rounded-xs text-muted opacity-0 group-hover:opacity-100 hover:bg-tint/10 hover:text-ink focus-visible:opacity-100 touch:static touch:size-10 touch:opacity-100"><X size={13} /></button>}
              </div>))}
            {!d.rows.length && <p className="py-1 text-[13px] text-muted">Drop a project here to plan its next step.</p>}
          </section>))}
        {!m.days.length && <p className="text-[13px] text-muted">Add a list in Settings, under Plans.</p>}
      </div>
    </section>
  );
}
