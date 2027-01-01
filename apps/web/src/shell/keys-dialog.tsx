import { Dialog } from "@dynadoro/ui/components/base";
import { IconButton, Kbd } from "@dynadoro/ui/components/button";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";
import { findKeys, KEY_LIST } from "./key-list";
import { useShell } from "./shell";

export function KeysDialog() {
  const s = useShell(), open = s.ui.use((u) => u.keys);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => s.ui.set({ keys: o })}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-60 flex h-[min(680px,calc(100dvh-40px))] w-[min(760px,calc(100vw-32px))] -translate-1/2 flex-col overflow-hidden rounded-xl bg-surface shadow-pop ring-1 ring-line-hi outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0">
          <div className="flex shrink-0 items-center justify-between py-3.5 pr-3.5 pl-6"><Dialog.Title className="text-[18px] font-semibold tracking-[-.02em]">Keyboard shortcuts</Dialog.Title><Dialog.Close render={<IconButton label="Close" keys="Esc"><X size={17} /></IconButton>} /></div>
          <List />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function List() {
  const [q, setQ] = useState(""), box = useRef<HTMLDivElement>(null), found = findKeys(KEY_LIST(), q);
  return <>
    <label className="relative mx-6 mb-3.5 block shrink-0"><Search size={15} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
      <input autoFocus aria-label="Search shortcuts" placeholder="Search by what it does or its keys" value={q} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={(e) => { setQ(e.target.value); box.current!.scrollTop = 0; }}
        onKeyDown={(e) => { const by = { ArrowDown: 48, ArrowUp: -48, PageDown: 400, PageUp: -400 }[e.key]; if (by && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) { e.preventDefault(); box.current!.scrollTop += by; } }}
        className="h-9 w-full rounded-md bg-panel pr-3 pl-9 text-[14px] ring-1 ring-line-hi outline-none placeholder:text-muted focus:ring-focus-b/50 touch:text-[16px]" /></label>
    <div ref={box} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-6">
      {/* The columns have a box of their own: on the scroller itself, Safari adds columns sideways instead of scrolling. */}
      <div aria-live="polite" className="columns-2 gap-9 pb-6 phone:columns-1">
        {found.map(([title, rows]) => <section key={title} className="mb-5 break-inside-avoid"><h3 className="label pb-1.5">{title}</h3>
          <dl className="divide-y divide-line">{rows.map(([key, what]) => <div key={what} className="flex items-baseline justify-between gap-4 py-1.5 text-[13px]"><dt className="text-ink-2">{what}</dt><dd className="shrink-0"><Kbd className="touch:inline-block">{key}</Kbd></dd></div>)}</dl></section>)}
      </div>
      {!found.length && <p className="px-3 py-10 text-center text-[13px] text-muted">Nothing matches “{q.trim()}”. Try a shorter word.</p>}
    </div>
  </>;
}
