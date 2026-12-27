import { cn } from "@dynadoro/ui/lib/utils";
import type { Ref } from "react";

/** How far along something is. The arc is `pathLength` 1, so a ref can move it without a render. */
export function Ring({ frac, size = 20, stroke = 2.6, rest, live, className, arcRef }: { frac: number; size?: number; stroke?: number; rest?: boolean; live?: boolean; className?: string; arcRef?: Ref<SVGCircleElement> }) {
  const r = 10 - stroke / 2;
  return (
    <span className={cn("relative grid shrink-0 place-items-center", rest ? "text-rest-a" : "text-focus-b", className)} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 20 20" width={size} height={size} className="-rotate-90">
        <circle cx="10" cy="10" r={r} fill="none" strokeWidth={stroke} className="stroke-tint/12" />
        <circle ref={arcRef} cx="10" cy="10" r={r} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" pathLength={1}
          strokeDasharray="1 1" strokeDashoffset={1 - Math.min(1, Math.max(0, frac))} opacity={frac > 0 || arcRef ? 1 : 0} />
      </svg>
      {live && <span className="absolute size-[35%] animate-dot rounded-full bg-current" />}
    </span>
  );
}
