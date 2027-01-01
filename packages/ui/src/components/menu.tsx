import { Menu as Base } from "@base-ui/react/menu";
import { cn } from "@dynadoro/ui/lib/utils";
import type { ReactElement, ReactNode } from "react";

export function Menu({ trigger, anchor, align = "end", focusAfter, children, label, open, onOpenChange }: { trigger?: ReactElement; /** where it hangs when nothing opens it by itself */ anchor?: DOMRect; align?: "start" | "end"; /** what has the keyboard once it's closed; by default, what had it */ focusAfter?(): HTMLElement | null; label: string; children: ReactNode; open?: boolean; onOpenChange?(open: boolean): void }) {
  return (
    <Base.Root open={open} onOpenChange={onOpenChange} modal={false}>
      {trigger && <Base.Trigger render={trigger} />}
      <Base.Portal>
        <Base.Positioner align={align} anchor={anchor && { getBoundingClientRect: () => anchor }} sideOffset={6} collisionPadding={10} className="z-60 outline-none">
          <Base.Popup aria-label={label} finalFocus={focusAfter} className="max-h-(--available-height) w-75 max-w-[calc(100vw-20px)] origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-lg bg-surface p-1.5 shadow-pop ring-1 ring-line-hi outline-none transition-[transform,opacity] duration-150 data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0">{children}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
const ITEM = "flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-ink-2 outline-none transition-colors data-highlighted:bg-panel-hi data-highlighted:text-ink touch:min-h-12";
const Words = ({ name, sub }: { name: string; sub?: string }) => (
  <span className="flex min-w-0 flex-1 flex-col"><span className="text-[13.5px] font-medium touch:text-[16px]">{name}</span>{sub && <span className="text-[12px] text-muted touch:text-[13px]">{sub}</span>}</span>
);
export function MenuItem({ name, sub, keys, danger, onPick, stay }: { name: string; sub?: string; keys?: string; danger?: boolean; onPick(): void; /** keep the menu open (a second press confirms) */ stay?: boolean }) {
  return <Base.Item className={cn(ITEM, danger && "text-danger data-highlighted:bg-danger/10 data-highlighted:text-danger")} onClick={onPick} closeOnClick={!stay}><Words name={name} sub={sub} />{keys && <span className="text-[12px] text-faint touch:hidden">{keys}</span>}</Base.Item>;
}
export function MenuSwitch({ name, sub, keys, on, onChange }: { name: string; sub?: string; keys?: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <Base.CheckboxItem className={ITEM} checked={on} onCheckedChange={onChange} closeOnClick={false}>
      <Words name={name} sub={sub} />{keys && <span className="text-[12px] text-faint touch:hidden">{keys}</span>}
      <span aria-hidden="true" className={cn("relative h-4.5 w-7.5 shrink-0 rounded-full transition-colors", on ? "bg-focus-b" : "bg-tint/20")}><span className={cn("absolute top-0.5 left-0.5 size-3.5 rounded-full bg-knob shadow-sm transition-transform", on && "translate-x-3")} /></span>
    </Base.CheckboxItem>
  );
}
export const MenuLine = () => <Base.Separator className="mx-2 my-1 h-px bg-line" />;
