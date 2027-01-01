import { Button } from "@dynadoro/ui/components/button";
import { useLayoutEffect, useRef, useState } from "react";
import { useShell } from "./shell";

/** Which days your work fits: Days, Week or Runway (docs/PRODUCT.md "Dates"). Drawn by web/dates/ui.js. */
export function AheadView() {
  const s = useShell(), box = useRef<HTMLElement>(null), here = s.dates.store.use((x) => x.here), [failed, fail] = useState(0);
  useLayoutEffect(() => {
    if (!here) { let on = true; void s.dates.load().then((u) => { if (on && !u) fail((n) => n + 1); }); return () => { on = false; }; }
    const ui = s.dates.ui!; ui.ahead(box.current); s.settle(); return () => ui.ahead(null);
  }, [s, here]);
  return <>
    <div className="mx-auto w-full max-w-[1280px] px-[clamp(16px,3vw,40px)] pt-3 phone:px-4.5"><section ref={box} aria-label="Ahead" className="relative" /></div>
    {!here && !!failed && <div className="px-[clamp(16px,3vw,40px)]"><p className="pb-3 text-muted">Ahead didn’t open. Check your connection.</p><Button onClick={() => void s.dates.load()}>Try again</Button></div>}
    <div className="h-[calc(var(--bar-bottom)+40px)]" />
  </>;
}
