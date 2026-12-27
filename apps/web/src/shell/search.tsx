import type { Core, Doc, Hit } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { Ring } from "@dynadoro/ui/components/ring";
import { cn } from "@dynadoro/ui/lib/utils";
import { Search as Glass, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LineButton } from "./line";
import { pageName } from "./places";
import { useCore, useShell } from "./shell";
import { useSize } from "./size";

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function ago(t: number | undefined, now = Date.now()) {
  const m = Math.round((now - (t ?? 0)) / 60000); if (!t || m < 0) return "";
  if (m < 1) return "just now"; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.round(m / 60)}h ago`;
  const d = Math.round(m / 1440); return d === 1 ? "yesterday" : d < 7 ? `${d} days ago` : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
/** Pages whose name has every word, and matching lines by page, last edited first. */
export function results(core: Core, q: string) {
  const words = fold(q).split(/\s+/).filter(Boolean), byEdit = (a: Doc, b: Doc) => (b.updated ?? 0) - (a.updated ?? 0), docs = [...core.state.docs].sort(byEdit);
  if (!words.length) return { pages: docs.slice(0, 8), groups: [] as { doc: Doc; hits: Hit[] }[], total: 0 };
  const hits = core.find(q), groups = docs.map((doc) => ({ doc, hits: hits.filter((h) => h.docId === doc.id) })).filter((g) => g.hits.length);
  return { pages: docs.filter((d) => words.every((w) => fold(pageName(d)).includes(w))), groups, total: hits.length };
}
export function PageButton({ doc, onPick, active, id, sub }: { doc: Doc; onPick(): void; active?: boolean; id?: string; sub?: string }) {
  const { core } = useShell(), p = core.summary(doc), edited = ago(doc.updated);
  return (
    <button type="button" id={id} data-active={active || undefined} onClick={onPick} className="-mx-2.5 flex w-[calc(100%+20px)] items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-panel data-active:bg-panel-hi data-active:ring-1 data-active:ring-inset data-active:ring-line-hi touch:min-h-13">
      <Ring frac={p.frac} live={p.running} /><span className="flex min-w-0 flex-col"><span className="truncate font-medium">{p.name}</span><span className="truncate text-[12px] text-muted phone:text-[13px]">{sub ?? `${doc.kind === "plan" ? "Plan" : "Project"}${edited ? ` · edited ${edited}` : ""}`}</span></span>
    </button>
  );
}
const MORE = 6;
/** The list under a search, wherever it's typed. `sel` is the row the arrows are on. */
export function Results({ q, sel, onGo }: { q: string; sel?: number; onGo?(): void }) {
  const s = useShell(), core = useCore(), { pages, groups } = results(core, q); let n = -1;
  const row = () => { n++; return { active: n === sel, id: `r${n}` }; };
  if (!pages.length && !groups.length) return <div className="flex flex-col items-center gap-1 py-14 text-center"><p className="text-[16px] font-semibold">Nothing matches “{q.trim()}”</p><p className="text-muted">{/\s/.test(q.trim()) ? "Fewer words may find it." : "Try a shorter word, or part of one."}</p></div>;
  return (
    <div data-results className="flex flex-col">
      {!!pages.length && <><h2 className="label pt-3 pb-1.5">{q.trim() ? "Pages" : "Recent"}</h2>{pages.map((d) => <PageButton key={d.id} doc={d} {...row()} onPick={() => { onGo?.(); s.openPage(d.id); }} />)}</>}
      {groups.map(({ doc, hits }) => <section key={doc.id} aria-label={pageName(doc)} className="pt-4">
        <h2 className="flex items-baseline gap-2 pb-0.5 text-[13.5px] font-semibold phone:text-[15px]">{pageName(doc)}<span className="text-[12px] font-normal text-muted nums">{hits.length}</span></h2>
        {hits.slice(0, MORE).map((h) => <LineButton key={h.line} doc={doc} line={h.line} ranges={h.ranges} {...row()} onPick={() => { onGo?.(); s.openPage(doc.id, { line: h.line, col: h.ranges.at(-1)?.[1], glow: true }); }} />)}
        {hits.length > MORE && <button type="button" onClick={() => { onGo?.(); s.openPage(doc.id); setTimeout(() => s.ui.set({ find: { q, i: 0 } }), 80); }} className="py-2 text-[13px] text-link touch:min-h-11">{hits.length - MORE} more on this page</button>}
      </section>)}
      {!q.trim() && <p className="mt-5 max-w-[60ch] text-[13px] text-pretty text-muted phone:text-[14px]">Words can come in any order, and case and accents don’t matter. #tag keeps to a tag; “two words” in quotes stay together.</p>}
    </div>
  );
}
/** Arrows move a highlight, Enter presses it: shared by the search page and the pages sheet. */
export function useListKeys(q: string) {
  const [sel, set] = useState(0); useEffect(() => set(0), [q]);
  const pick = (n: number) => document.querySelector<HTMLElement>(`[data-results] #r${n}`);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const all = document.querySelectorAll("[data-results] [id^=r]").length, d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (d && all) { e.preventDefault(); const n = (sel + d + all) % all; set(n); pick(n)?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); pick(sel)?.click(); }
  };
  return { sel, onKeyDown };
}
export function SearchField({ q, onChange, onKeyDown, onClose, placeholder = "Search every page", focus, className }: { q: string; onChange(q: string): void; onKeyDown?(e: React.KeyboardEvent): void; onClose?(): void; placeholder?: string; focus?: boolean; className?: string }) {
  const el = useRef<HTMLInputElement>(null); useEffect(() => { if (focus) el.current?.focus(); }, [focus]);
  return (
    <search className={cn("flex h-12 items-center gap-1 rounded-lg bg-surface pr-1.5 pl-3.5 ring-1 ring-line-hi focus-within:ring-focus-b/45", className)}>
      <Glass size={17} className="shrink-0 text-faint" aria-hidden="true" /><input ref={el} value={q} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={placeholder} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-[16px] outline-none" />
      {(onClose || q) && <IconButton small label={onClose ? "Close search" : "Clear"} onClick={() => (onClose ? onClose() : onChange(""))}><X size={16} /></IconButton>}
    </search>
  );
}
export function SearchView({ q }: { q: string }) {
  const s = useShell(), phone = useSize() === "phone", keys = useListKeys(q), core = useCore(), { groups, total } = results(core, q);
  const field = <SearchField focus q={q} onChange={(v) => s.go("/search", { search: v ? { q: v } : {}, replace: true, keep: true })} onKeyDown={keys.onKeyDown} onClose={s.closePlace} className="shadow-bar" />;
  return (
    <div className="mx-auto w-full max-w-[760px] px-[clamp(16px,4vw,48px)] pt-3 pb-[calc(var(--bar-bottom)+80px)] phone:px-4.5">
      <h1 className="sr-only">Search</h1>
      {!phone && <div className="sticky top-[calc(var(--bar-top)+4px)] z-15 -mx-2">{field}</div>}
      <p aria-live="polite" className={cn("pt-2 text-[13px] text-muted nums", !total && "sr-only")}>{total ? `${total} match${total === 1 ? "" : "es"} on ${groups.length} page${groups.length === 1 ? "" : "s"}` : q ? "No matches" : ""}</p>
      <Results q={q} sel={phone ? undefined : keys.sel} />
      {/* At the thumb, right above the keyboard. */}
      {phone && <div className="fixed inset-x-0 bottom-[calc(var(--bar-bottom)+var(--kb,0px))] z-30 bg-page/92 p-3 backdrop-blur-md">{field}</div>}
    </div>
  );
}
