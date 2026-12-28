import { Button, IconButton } from "@dynadoro/ui/components/button";
import { X } from "lucide-react";
import { LineButton } from "./line";
import { pageName } from "./places";
import { useCore, useShell } from "./shell";

/** Every line with a tag, page by page. */
export function TagView({ tag }: { tag: string }) {
  const s = useShell(), core = useCore(), groups = core.tagged(tag), n = groups.reduce((a, g) => a + g.lines.length, 0), up = tag.includes("/") ? tag.slice(0, tag.lastIndexOf("/")) : null;
  const kids = core.tags().filter((t) => t.tag.startsWith(`${tag}/`) && !t.tag.slice(tag.length + 1).includes("/")), hint = core.state.settings.tags.find((t) => t.name === tag)?.hint;
  return (
    <div data-t={tag} className="mx-auto w-full max-w-[760px] px-[clamp(16px,4vw,48px)] pt-3 pb-[calc(var(--bar-bottom)+80px)] phone:px-4.5">
      <header className="flex items-center gap-3"><h1 className="min-w-0 flex-1 truncate text-[28px] leading-tight font-bold tracking-[-.028em] text-tag phone:text-[30px]">{up && <button type="button" onClick={() => s.openTag(up)} className="text-muted hover:text-tag">#{up}/</button>}{up ? tag.slice(up.length + 1) : `#${tag}`}</h1><IconButton label="Back to the page" keys="Esc" onClick={s.closePlace}><X size={18} /></IconButton></header>
      <p className="pt-1 text-muted">{hint ? `${hint}. ` : ""}{n ? `${n} line${n === 1 ? "" : "s"} on ${groups.length} page${groups.length === 1 ? "" : "s"}` : ""}</p>
      {!!kids.length && <div className="flex flex-wrap gap-1.5 pt-3">{kids.map((k) => <Button key={k.tag} size="pill" className="bg-tag/9 text-tag ring-tag/20 hover:bg-tag/16 hover:text-tag" onClick={() => s.openTag(k.tag)}>#{k.tag}<span className="opacity-75 nums">{k.count}</span></Button>)}</div>}
      {!n && <p className="mt-8 max-w-[46ch] text-pretty text-ink-2">Add <span className="page-text rounded-xs bg-tag/11 px-1 text-tag">#{tag}</span> to any line, in a plan or a project, and it shows up here.</p>}
      {groups.map((g) => { const d = core.doc(g.docId); return d && <section key={d.id} aria-label={pageName(d)} className="mt-5 border-t border-line pt-3.5">
        <button type="button" onClick={() => s.openPage(d.id, { at: null, tag })} title="Open the page with these lines picked out" className="flex items-baseline gap-2 pb-1 text-[14px] font-semibold hover:text-link phone:min-h-11 phone:items-center phone:text-[16px]">{pageName(d)}<span className="text-[12px] font-normal text-muted">{d.kind === "plan" ? "Plan" : "Project"}</span></button>
        {g.lines.map((l) => <LineButton key={l} doc={d} line={l} onPick={() => s.openPage(d.id, { line: l, tag, glow: true })} />)}
      </section>; })}
    </div>
  );
}
