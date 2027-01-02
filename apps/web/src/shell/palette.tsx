import { Dialog } from "@dynadoro/ui/components/base";
import { Kbd } from "@dynadoro/ui/components/button";
import { Ring } from "@dynadoro/ui/components/ring";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keyFor, type KeyId } from "./keys";
import { LineText } from "./line";
import { hasMini } from "./mini";
import { pageName } from "./places";
import { ago, results } from "./search";
import { useCore, useShell } from "./shell";
import { spaced } from "./side";
import { mapRoom } from "./size";
import { command, PALETTE_FIELD, showSide } from "./use-keys";

interface Entry { id: string; group: string; name: ReactNode; sub?: string; lead?: ReactNode; keys?: string; run(): void }
/** ⌘K: pages, lines and commands, one list. */
export function Palette() {
  const s = useShell(), open = s.ui.use((u) => u.palette), close = () => s.ui.set({ palette: false });
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup aria-label="Go to" className="fixed top-[max(12vh,16px)] left-1/2 z-60 flex max-h-[min(560px,76dvh)] w-[min(620px,calc(100vw-24px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-surface shadow-pop ring-1 ring-line-hi outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"><List close={close} /></Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function List({ close }: { close(): void }) {
  const s = useShell(), core = useCore(), [q, setQ] = useState(() => s.ui.get().early), [sel, setSel] = useState(0), box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), run = core.run(), set = core.state.settings;
  const entries = useMemo(() => {
    const cmd = (id: KeyId, name: string): Entry => ({ id, group: "Do", name, keys: keyFor(id), run: () => command(s, id) });
    const live = !!run && run.phase !== "done";
    const doing = [
      ...(live ? [cmd("toggle", run.paused || run.held ? "Resume" : "Pause"), cmd("done", "Done: check off the running step"), cmd("skip", "Finish the block"), cmd("add5", "Add 5 minutes"), cmd("show", "Go to the running line"), cmd("end", "End the timer")] : [cmd("start", "Start")]),
      cmd("ahead", "Ahead: which days your work fits"), ...(mapRoom.matches ? [cmd("map", "The map: every project at once")] : []), cmd("newPlan", "New plan"), cmd("newProject", "New project"), { id: "newFolder", group: "Do", name: "New folder", run: () => { showSide(s); s.side.newFolder(s.side.homeDir()); } } satisfies Entry, cmd("findAll", "Search every page"), cmd("planFor", "Plan this line for…"), cmd("focusMode", set.focusMode ? "Turn off focus mode" : "Focus mode"), cmd("hideDone", set.hideDone ? "Show done lines" : "Hide done lines"),
      ...(hasMini(s) ? [cmd("mini", "Mini timer")] : []), cmd("side", "Show or hide the sidebar"),
      { id: "theme", group: "Do", name: set.theme === "light" ? "Dark theme" : "Light theme", run: () => s.set({ theme: set.theme === "light" ? "dark" : "light" }) } satisfies Entry, cmd("settings", "Settings"), cmd("keys", "Keyboard shortcuts"),
    ];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = results(core, q);
    const pages = found.pages.slice(0, 6).map((d): Entry => { const p = core.summary(d); return { id: `p${d.id}`, group: "Pages", name: p.name, sub: d.dir ? spaced(d.dir) : ago(d.updated), lead: <Ring frac={p.frac} live={p.running} size={17} />, run: () => s.openPage(d.id) }; });
    const lines = found.groups.flatMap(({ doc, hits }) => hits.slice(0, 5).map((h): Entry => ({ id: `${doc.id}:${h.line}`, group: "Lines", name: <LineText doc={doc} line={h.line} ranges={h.ranges} className="truncate text-[13.5px]" />, sub: pageName(doc), run: () => s.openPage(doc.id, { line: h.line, col: h.ranges.at(-1)?.[1], glow: true }) }))).slice(0, 12);
    const acts = doing.filter((c) => words.every((w) => String(c.name).toLowerCase().includes(w)));
    return words.length ? [...pages, ...acts.slice(0, 6), ...lines] : [...pages, ...acts];
  }, [q, core, core.version, s, run?.phase, run?.held, set]); // eslint-disable-line
  const at = Math.min(sel, Math.max(0, entries.length - 1));
  useEffect(() => { box.current?.querySelector(`#pal-${at}`)?.scrollIntoView({ block: "nearest" }); }, [at, entries]);
  // What was typed before this was here is in it already; writing goes on after it.
  useLayoutEffect(() => { const n = input.current!.value.length; input.current!.setSelectionRange(n, n); s.ui.set({ early: "" }); }, [s]);
  const go = (e: Entry | undefined) => { if (e) { close(); setTimeout(e.run, 0); } };
  return <>
    <input ref={input} autoFocus role="combobox" aria-expanded="true" aria-controls="pal" aria-activedescendant={entries.length ? `pal-${at}` : undefined} aria-label={PALETTE_FIELD} placeholder={PALETTE_FIELD} value={q} spellCheck={false} autoComplete="off" autoCorrect="off"
      onChange={(e) => { setQ(e.target.value); setSel(0); }} className="h-13 shrink-0 border-b border-line bg-transparent px-5 text-[16px] outline-none"
      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (d && entries.length) { e.preventDefault(); setSel((at + d + entries.length) % entries.length); } else if (e.key === "Enter" && !e.metaKey) { e.preventDefault(); go(entries[at]); } }} />
    <div ref={box} id="pal" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
      {entries.map((e, i) => <div key={e.id}>{e.group !== entries[i - 1]?.group && <p role="presentation" className="label px-3 pt-2.5 pb-1.5">{e.group}</p>}
        <div id={`pal-${i}`} role="option" aria-selected={i === at} onPointerMove={() => { if (i !== at) setSel(i); }} onClick={() => go(e)} className="flex min-h-9 items-center gap-3 rounded-md px-3 py-1.5 text-ink-2 aria-selected:bg-panel-hi aria-selected:text-ink touch:min-h-12">{e.lead}<span className="min-w-0 flex-1 truncate">{e.name}</span>{e.sub && <span className="max-w-[40%] shrink-0 truncate text-[12px] text-muted">{e.sub}</span>}{e.keys && <Kbd>{e.keys}</Kbd>}</div></div>)}
      {!entries.length && <p className="px-3 py-10 text-center text-muted">Nothing matches “{q.trim()}”. Try a shorter word.</p>}
    </div>
  </>;
}
