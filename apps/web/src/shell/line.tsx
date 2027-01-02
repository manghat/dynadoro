import { chipOf, type Doc } from "@dynadoro/core";
import { cn } from "@dynadoro/ui/lib/utils";
import { Fragment, type ReactNode } from "react";
import { useShell } from "./shell";

/** One line of a page, shown somewhere else (a tag, a search, a backlink), in the page's own type and colours. */
export function LineText({ doc, line, ranges = [], className, links }: { doc: Doc; line: number; ranges?: [number, number][]; className?: string; /** Web links open. Not inside a button. */ links?: boolean }) {
  const { core } = useShell(), raw = doc.text.split("\n")[line] ?? "", lead = raw.length - raw.trimStart().length, L = core.lines(doc)[line];
  // Cut the text at every place a token or a match starts or ends, then dress each piece. Text only, never markup.
  const toks = core.tokens(raw, doc.kind, L), cuts = [...new Set([lead, raw.length, ...toks.flatMap((t) => [t.from, t.to]), ...ranges.flat()])].filter((n) => n >= lead && n <= raw.length).sort((a, b) => a - b);
  if (toks.some((t) => t.cls === "hl-dt")) core.dates.index();
  return (
    <span className={cn("page-text text-[14px] leading-normal [overflow-wrap:anywhere] phone:text-[15.5px]", L?.done && "text-muted", className)}>
      {cuts.slice(0, -1).map((from, i) => {
        const to = cuts[i + 1]!, text = raw.slice(from, to), over = toks.filter((x) => x.from <= from && x.to >= to), hit = ranges.some(([a, b]) => a <= from && b >= to);
        const date = over.find((x) => /^hl-date\b/.test(x.cls));
        if (date) { if (from !== date.from) return null; const c = chipOf(core.dates, doc.id, line, raw.slice(date.from, date.to)); return <span key={from} className={`${c.cls} pointer-events-none`} data-l={c.label} title={c.title || undefined} />; }
        // Markdown's own marks are for the editor. Here only what they mean shows.
        if (over.some((x) => /\b(hl|md)-mk\b/.test(x.cls)) && !hit) return null;
        const piece = over.reduceRight<ReactNode>((inside, x) => (links && x.cls === "hl-link" && /^https?:\/\//i.test(x.href ?? "") ? <a className={x.cls} href={x.href} target="_blank" rel="noopener noreferrer">{inside}</a> : <span className={x.cls} data-t={x.tag} data-m={x.mention}>{inside}</span>), text);
        return <Fragment key={from}>{hit ? <mark className="rounded-[3px] bg-(--hit-soft) text-inherit">{piece}</mark> : piece}</Fragment>;
      })}
    </span>
  );
}
export function LineButton({ doc, line, ranges, onPick, active, id }: { doc: Doc; line: number; ranges?: [number, number][]; onPick(): void; active?: boolean; id?: string }) {
  const { core } = useShell(), path = core.lines(doc)[line]?.path ?? [];
  return (
    <button type="button" id={id} data-active={active || undefined} onClick={onPick} className="-mx-2.5 flex w-[calc(100%+20px)] flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-panel data-active:bg-panel-hi data-active:ring-1 data-active:ring-inset data-active:ring-line-hi touch:min-h-11 touch:justify-center">
      {!!path.length && <span className="truncate text-[12px] text-muted phone:text-[13px]">{path.join(" › ")}</span>}
      <LineText doc={doc} line={line} ranges={ranges} />
    </button>
  );
}
