import { cn } from "@dynadoro/ui/lib/utils";
import type { ComponentProps } from "react";

const LOOK = {
  /** The one thing to do here. At most one on a surface. */
  primary: "fill-focus text-on-accent font-semibold shadow-[inset_0_1px_0_var(--hilite)] hover:brightness-105",
  rest: "fill-rest text-on-accent font-semibold shadow-[inset_0_1px_0_var(--hilite)] hover:brightness-105",
  /** Start, where it sits quietly beside words. */
  soft: "bg-focus-b/12 text-focus-ink font-semibold hover:bg-focus-b/20",
  plain: "bg-tint/6 text-ink-2 font-medium ring-1 ring-inset ring-line hover:bg-tint/10 hover:text-ink",
  quiet: "text-muted font-medium hover:bg-tint/6 hover:text-ink",
  danger: "text-danger font-medium bg-danger/10 hover:bg-danger/16",
};
const SIZE = {
  sm: "h-8 rounded-sm px-3 text-[13px] touch:h-11 touch:rounded-md touch:px-4 touch:text-[15px]",
  pill: "h-7 rounded-full px-3 text-[12.5px] touch:h-11 touch:px-4 touch:text-[15px]",
  lg: "h-12 rounded-lg px-5 text-[16px]",
};
export function Button({ look = "plain", size = "sm", className, ...props }: ComponentProps<"button"> & { look?: keyof typeof LOOK; size?: keyof typeof SIZE }) {
  return <button type="button" {...props} className={cn(
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap leading-none transition-[background-color,color,transform,filter] active:scale-[.97] disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0",
    LOOK[look], SIZE[size], className)} />;
}

/** An icon that does something. It always has a name; `keys` shows in its tooltip where there's a keyboard. */
export function IconButton({ label, keys, small, className, ...props }: Omit<ComponentProps<"button">, "aria-label"> & { label: string; keys?: string; small?: boolean }) {
  return <button type="button" aria-label={label} title={keys ? `${label}  ${keys}` : label} {...props} className={cn(
    "grid shrink-0 place-items-center rounded-md text-muted transition-[background-color,color,transform] hover:bg-panel-hi hover:text-ink active:scale-[.94] disabled:pointer-events-none disabled:opacity-35 aria-expanded:bg-panel-hi aria-expanded:text-ink",
    small ? "size-7 rounded-sm" : "size-8.5", "touch:size-11 touch:rounded-lg", className)} />;
}

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return <kbd {...props} className={cn("inline-block rounded-xs bg-tint/7 px-1.5 py-1 font-sans text-[11.5px] leading-none font-medium whitespace-nowrap text-ink-2 ring-1 ring-inset ring-line touch:hidden", className)} />;
}
