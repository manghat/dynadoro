import type { Core, Doc, PageSummary } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { Ring } from "@dynadoro/ui/components/ring";
import { cn } from "@dynadoro/ui/lib/utils";
import { PanelLeft, Plus, Settings as Gear } from "lucide-react";
import { Clock } from "./clock";
import { keyFor, pageKey } from "./keys";
import { useCore, useShell } from "./shell";
import { TryList } from "./try-list";
import { toggleSide } from "./use-keys";

export const sideOrder = (core: Core): Doc[] => [...core.state.docs.filter((d) => d.kind === "plan"), ...core.state.docs.filter((d) => d.kind === "project")];
/** Tags in use, then the starter ones not used yet (count 0), so they can be found before they're needed. */
export function allTags(core: Core) {
  const all = core.tags();
  return { used: all.filter((t) => t.count), spare: all.filter((t) => !t.count) };
}
export function useCurrent() {
  const s = useShell(); s.ui.use((u) => u.places);
  return s.place();
}

function Item({ p, n, rail }: { p: PageSummary; n: number; rail: boolean }) {
  const s = useShell(), here = useCurrent(), on = here.k === "page" && here.id === p.docId, run = p.running ? s.core.run() : null, counting = run && !run.held && (run.phase === "running" || run.phase === "paused");
  const ring = <Ring frac={p.frac} live={p.running} />;
  const title = `${p.name} · ${p.sub}${n <= 9 ? `  ${pageKey(n)}` : ""}`;
  if (rail) return <button type="button" title={title} aria-label={`${p.name}, ${p.sub}`} aria-current={on ? "page" : undefined} onClick={() => s.openPage(p.docId)} className="grid size-10 place-items-center rounded-md transition-colors hover:bg-panel-hi aria-[current]:bg-panel-hi aria-[current]:ring-1 aria-[current]:ring-inset aria-[current]:ring-line-hi touch:size-11">{ring}</button>;
  return (
    <button type="button" title={title} aria-current={on ? "page" : undefined} onClick={() => s.openPage(p.docId)}
      className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-ink-2 transition-colors hover:bg-panel aria-[current]:bg-panel-hi aria-[current]:text-ink aria-[current]:ring-1 aria-[current]:ring-inset aria-[current]:ring-line">
      {ring}
      <span className="flex min-w-0 flex-1 flex-col"><span className="truncate font-medium">{p.name}</span><span className="truncate text-[12px] text-muted nums">{p.sub}</span></span>
      {counting && <Clock className={cn("text-[12px]", run.isBreak || run.won ? "text-rest-ink" : "text-focus-ink")} />}
    </button>
  );
}
function Head({ children, add }: { children: string; add?: { label: string; keys: string; run(): void } }) {
  return <div className="flex h-9 items-end justify-between pr-1 pb-1.5 pl-2.5"><h2 className="label">{children}</h2>{add && <IconButton small label={add.label} keys={add.keys} onClick={add.run} className="-mb-1.5"><Plus size={15} /></IconButton>}</div>;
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

export function Sidebar({ rail }: { rail: boolean }) {
  const s = useShell(), core = useCore(), here = useCurrent(), docs = sideOrder(core), plans = docs.filter((d) => d.kind === "plan"), projects = docs.filter((d) => d.kind === "project"), tags = allTags(core);
  const items = (list: Doc[], from: number) => list.map((d, i) => <Item key={d.id} p={core.summary(d)} n={from + i + 1} rail={rail} />);
  const settings = here.k === "settings";
  if (rail) return (
    <nav aria-label="Pages" className="fixed inset-y-0 left-0 z-20 flex w-15 flex-col items-center border-r border-line pt-[calc(var(--safe-t)+11px)] pb-3">
      <IconButton label="Show the sidebar" keys={keyFor("side")} onClick={() => toggleSide(s)}><PanelLeft size={18} strokeWidth={1.7} /></IconButton>
      <div className="no-bar mt-3 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto p-1">
        {items(plans, 0)}{!!plans.length && !!projects.length && <span className="my-1.5 h-px w-5 shrink-0 bg-line-hi" />}{items(projects, plans.length)}
        <IconButton label="New plan" keys={keyFor("newPlan")} onClick={() => s.newPage("plan")} className="mt-1"><Plus size={17} /></IconButton>
      </div>
      <IconButton label="Settings" keys={keyFor("settings")} aria-current={settings ? "page" : undefined} onClick={() => (settings ? s.closePlace() : s.openSettings())} className="aria-[current]:text-focus-ink"><Gear size={17} strokeWidth={1.7} /></IconButton>
    </nav>
  );
  return (
    <nav aria-label="Pages" className="fixed inset-y-0 left-0 z-20 flex w-62 flex-col border-r border-line bg-panel pt-[var(--safe-t)]">
      <div className="flex h-14 shrink-0 items-center justify-between pr-2.5 pl-5"><Brand /><IconButton label="Hide the sidebar" keys={keyFor("side")} onClick={() => toggleSide(s)}><PanelLeft size={18} strokeWidth={1.7} /></IconButton></div>
      <div className="no-bar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-4">
        <Head add={{ label: "New plan", keys: keyFor("newPlan"), run: () => s.newPage("plan") }}>Plans</Head>
        <div className="flex flex-col gap-0.5">{items(plans, 0)}{!plans.length && <Empty onClick={() => s.newPage("plan")}>New plan</Empty>}</div>
        <Head add={{ label: "New project", keys: keyFor("newProject"), run: () => s.newPage("project") }}>Projects</Head>
        <div className="flex flex-col gap-0.5">{items(projects, plans.length)}{!projects.length && <Empty onClick={() => s.newPage("project")}>New project</Empty>}</div>
        {(!!tags.used.length || !!tags.spare.length) && <>
          <div className="flex items-end justify-between"><Head>Tags</Head>{!!tags.spare.length && <button type="button" title="Hide the suggested tags you haven’t used. Settings brings them back" onClick={() => s.set({ tagStarters: false })} className="mb-0.5 rounded-xs px-1.5 py-1 text-[11.5px] text-faint hover:text-ink">Hide</button>}</div>
          {[...tags.used, ...tags.spare].map((t) => <TagRow key={t.tag} {...t} on={here.k === "tag" && here.tag === t.tag} />)}
        </>}
      </div>
      <TryList />
      <div className="shrink-0 border-t border-line p-2.5">
        <button type="button" title={`Settings  ${keyFor("settings")}`} aria-current={settings ? "page" : undefined} onClick={() => (settings ? s.closePlace() : s.openSettings())} className="flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted transition-colors hover:bg-panel hover:text-ink aria-[current]:text-ink touch:min-h-11 [&[aria-current]>svg]:text-focus-ink"><Gear size={17} strokeWidth={1.7} className="mx-0.5" />Settings</button>
      </div>
    </nav>
  );
}
const Empty = ({ children, onClick }: { children: string; onClick(): void }) => <button type="button" onClick={onClick} className="rounded-md border border-dashed border-line-hi px-3 py-2 text-left text-[13px] text-muted hover:text-ink">{children}</button>;
export const Brand = () => (
  <span className="flex items-center gap-2.5 font-round text-[16.5px] font-semibold tracking-[-.02em]">
    <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true"><path d="M9 2.4a6.6 6.6 0 1 1-6.3 4.6" fill="none" stroke="var(--focus-b)" strokeWidth="3.4" strokeLinecap="round" /><path d="M9 2.4a6.6 6.6 0 0 1 6.6 6.6" fill="none" stroke="var(--focus-a)" strokeWidth="3.4" strokeLinecap="round" /></svg>dynadoro
  </span>
);
