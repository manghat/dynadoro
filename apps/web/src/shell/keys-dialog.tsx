import { Dialog } from "@dynadoro/ui/components/base";
import { IconButton, Kbd } from "@dynadoro/ui/components/button";
import { X } from "lucide-react";
import { KEY_LIST } from "./keys";
import { useShell } from "./shell";

export function KeysDialog() {
  const s = useShell(), open = s.ui.use((u) => u.keys);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => s.ui.set({ keys: o })}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-60 flex max-h-[min(680px,calc(100dvh-40px))] w-[min(760px,calc(100vw-32px))] -translate-1/2 flex-col overflow-hidden rounded-xl bg-surface shadow-pop ring-1 ring-line-hi outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0">
          <div className="flex shrink-0 items-center justify-between py-3.5 pr-3.5 pl-6"><Dialog.Title className="text-[18px] font-semibold tracking-[-.02em]">Keyboard shortcuts</Dialog.Title><Dialog.Close render={<IconButton label="Close" keys="Esc"><X size={17} /></IconButton>} /></div>
          <div tabIndex={0} className="min-h-0 flex-1 columns-2 gap-9 overflow-y-auto overscroll-contain px-6 pb-6 outline-none phone:columns-1">
            {KEY_LIST().map(([title, rows]) => <section key={title} className="mb-5 break-inside-avoid"><h3 className="label pb-1.5">{title}</h3>
              <dl className="divide-y divide-line">{rows.map(([key, what]) => <div key={what} className="flex items-baseline justify-between gap-4 py-1.5 text-[13px]"><dt className="text-ink-2">{what}</dt><dd className="shrink-0"><Kbd className="touch:inline-block">{key}</Kbd></dd></div>)}</dl></section>)}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
