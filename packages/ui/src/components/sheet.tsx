import { Drawer } from "@base-ui/react/drawer";
import { cn } from "@dynadoro/ui/lib/utils";
import type { ReactNode } from "react";

/** A sheet from the bottom edge: it follows the finger, a flick puts it away, and its content scrolls inside it. */
export function Sheet({ open, onClose, title, hideTitle, foot, className, children }: {
  open: boolean; onClose(): void; title: string; hideTitle?: boolean;
  /** Pinned at the thumb, under the scrolling part. */
  foot?: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-scrim opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-250 data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0" />
        <Drawer.VirtualKeyboardProvider>
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            <Drawer.Popup className="flex max-h-[calc(100dvh-var(--safe-t)-28px)] w-full max-w-[560px] flex-col rounded-t-sheet bg-surface shadow-pop outline-none ring-1 ring-line-hi transition-transform duration-250 ease-[var(--ease-sheet)] [transform:translateY(var(--drawer-swipe-movement-y,0px))] after:absolute after:inset-x-0 after:top-full after:h-24 after:bg-surface data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)] data-swiping:duration-0 data-swiping:select-none">
              <div className="grid h-7 shrink-0 place-items-center" aria-hidden="true"><span className="h-1 w-9 rounded-full bg-tint/20" /></div>
              <Drawer.Title className={hideTitle ? "sr-only" : "shrink-0 px-5 pt-0.5 pb-3 text-[20px] leading-tight font-semibold tracking-[-.02em]"}>{title}</Drawer.Title>
              <Drawer.Content className={cn("no-bar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3", !foot && "pb-[calc(var(--safe-b)+16px)]", className)}>{children}</Drawer.Content>
              {foot && <div className="shrink-0 border-t border-line px-3 pt-2.5 pb-[calc(max(var(--safe-b),10px)+var(--drawer-keyboard-inset,0px))]">{foot}</div>}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.VirtualKeyboardProvider>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
