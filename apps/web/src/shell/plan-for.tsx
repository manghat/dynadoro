import { BaseMenu as Menu } from "@dynadoro/ui/components/base";
import { Sheet } from "@dynadoro/ui/components/sheet";
import { Check } from "lucide-react";
import { useCore, useShell } from "./shell";
import { useSize } from "./size";

/** Send a line to Today or Someday, or pick another day for it: a menu by the line, a sheet on a phone. 1 to 9 pick too. */
export function PlanFor() {
  const s = useShell(), core = useCore(), at = s.ui.use((u) => u.planFor), phone = useSize() === "phone", lists = at ? core.lists(at.docId, at.line) : [];
  const doc = at && core.doc(at.docId), line = doc && core.lines(doc)[at.line], close = () => s.ui.set({ planFor: null });
  // An edit from another device moved the lines while this was open: it mustn't act on whichever is there now.
  const same = () => { const ok = !!at && core.doc(at.docId)?.text === at.text; if (!ok) s.say("The page changed. Choose the line again."); return ok; };
  const send = (i: number) => { const l = lists[i]; if (!at || !l) return; close(); if (!same()) return; const r = s.run({ do: "planFor", docId: at.docId, line: at.line, list: l.list }); if (r.ok && !r.note) s.say(l.list < 0 ? "Taken off the plan" : `Planned for ${l.name}`, r.docId && r.docId !== at.docId ? { label: "Show", run: () => s.openPage(r.docId!, { line: r.line }) } : undefined, 4000); };
  // Once the menu has gone, so the picker keeps the keyboard.
  const another = () => { const to = at; close(); if (to && same()) setTimeout(() => s.dates.pick(to.docId, to.line, to.at), 60); };
  const row = "flex w-full items-center justify-between gap-4 rounded-md px-2.5 py-2 text-left text-[13.5px] font-medium text-ink-2 outline-none data-highlighted:bg-panel-hi data-highlighted:text-ink";
  if (phone) return <Sheet open={!!at} onClose={close} title={line ? `Plan “${line.title}” for` : "Plan for"}>{lists.map((l, i) => <button key={l.name} type="button" aria-current={l.on || undefined} onClick={() => send(i)} className="flex min-h-14 w-full items-center justify-between rounded-lg px-3 text-left text-[17px] font-medium active:bg-panel-hi">{l.name}{l.on && <Check size={19} className="text-rest-ink" />}</button>)}<button type="button" onClick={another} className="flex min-h-14 w-full items-center rounded-lg px-3 text-left text-[17px] font-medium active:bg-panel-hi">Another day…</button></Sheet>;
  return (
    <Menu.Root open={!!at} onOpenChange={(o) => { if (!o) close(); }} modal={false}>
      <Menu.Portal><Menu.Positioner anchor={at ? { getBoundingClientRect: () => at.at } : undefined} align="end" sideOffset={6} collisionPadding={10} className="z-60 outline-none">
        <Menu.Popup aria-label="Plan for" onKeyDown={(e) => { const n = +e.key; if (n >= 1 && n <= lists.length) { e.preventDefault(); send(n - 1); } else if (n === lists.length + 1) { e.preventDefault(); another(); } }} className="w-56 animate-rise rounded-lg bg-surface p-1.5 shadow-pop ring-1 ring-line-hi outline-none">
          <p className="label truncate px-2.5 pt-1.5 pb-2 leading-snug">{line ? `Plan “${line.title}” for` : "Plan for"}</p>
          {lists.map((l, i) => <Menu.Item key={l.name} onClick={() => send(i)} className={row}><span className="flex-1 truncate">{l.name}</span>{l.on && <Check size={15} className="text-rest-ink" aria-label="It’s on this one" />}<span className="text-[12px] text-faint">{i + 1}</span></Menu.Item>)}
          <Menu.Item onClick={another} className={row}><span className="flex-1 truncate">Another day…</span><span className="text-[12px] text-faint">{lists.length + 1}</span></Menu.Item>
        </Menu.Popup></Menu.Positioner></Menu.Portal>
    </Menu.Root>
  );
}
