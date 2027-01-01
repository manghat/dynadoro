import { cn } from "@dynadoro/ui/lib/utils";
import { X } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { itemsFor, tried, type TryItem } from "@/state/tried";
import { keyFor } from "./keys";
import { useCore, useShell, type Shell } from "./shell";
import { useTouch } from "./size";

export const useTried = () => useSyncExternalStore(tried.subscribe, tried.get);
const Typed = ({ children }: { children: string }) => <code className="page-text text-[.94em] whitespace-nowrap text-focus-ink in-data-did:text-inherit">{children}</code>;
const Key = ({ children }: { children: string }) => <b className="font-semibold whitespace-nowrap text-focus-ink in-data-did:text-inherit">{children}</b>;
/** The owner's words (docs/handoff/30-try-list.REPORT.md). The Mac app has the same ones: TRY_DAY in web/app.js. */
const words = (k: TryItem, touch: boolean): ReactNode => touch ? {
  write: <>Write a line, like <Typed>Reply to Sam</Typed>, then tap <Typed>- length</Typed></>,
  start: "Tap Start", done: "Swipe a line right to check it off", turn: "Hold a number, then slide up or down", left: "Swipe a line left for more",
}[k] : {
  write: <>Write something you’ll do today, like <Typed>Reply to Sam - 10</Typed></>,
  start: <>With the caret on it, press <Key>{keyFor("start")}</Key> to start</>,
  done: <>Check it off before its time is up: <Key>{keyFor("done")}</Key></>, turn: "Press on a number and drag up or down", left: null,
}[k];

/** To the place, and no further: it never does the thing for you. */
function goTo(s: Shell, k: TryItem, touch: boolean) {
  const { core } = s, here = s.page(), run = core.run(), plan = here?.kind === "plan" ? here : core.state.docs.find((d) => d.kind === "plan") ?? here;
  if (k === "done" && run && run.line >= 0) return s.openPage(run.docId, { line: run.line, glow: true, caret: !touch });
  if (!plan) return;
  const L = core.lines(plan), at = k === "write" ? -1 : L.findIndex((l) => l.type === "task" && !l.done && !l.isBreak);
  if (at >= 0) return s.openPage(plan.id, { line: at, glow: true, caret: !touch });
  s.openPage(plan.id); requestAnimationFrame(() => s.ledger.current?.focus("end"));
}

/** Things to try, on someone's first days: in the sidebar, or as a card under the page on a phone or tablet, where there is no open sidebar. Someone who had pages
 *  before never has one (state/tried.ts). */
export function TryList({ card }: { card?: boolean }) {
  const s = useShell(), core = useCore(), t = useTried(), touch = useTouch(), doc = core.doc(core.state.current), run = core.run();
  // Not under an empty page, where the guide is, nor in focus mode.
  if (!t || t.away || !doc?.text.trim() || (core.state.settings.focusMode && run && run.phase !== "done" && run.line >= 0)) return null;
  return (
    <section aria-labelledby="try-h" onPointerDown={(e) => { if (e.pointerType === "mouse") e.preventDefault(); }} onMouseDown={(e) => e.preventDefault() /* the caret stays where it was */}
      className={cn("group/try shrink-0", card ? "mt-6 rounded-xl px-4 pt-2 pb-2.5 ring-1 ring-inset ring-line" : "border-t border-line px-5 pt-2.5 pb-2")}>
      <div className="flex items-center justify-between"><h2 id="try-h" className={cn("font-semibold text-muted", card ? "text-[15px]" : "text-[12px]")}>Things to try</h2>
        <button type="button" aria-label="Put away" title="Put away" onClick={() => { tried.putAway(); s.say("It’s under “How this works” if you want it back."); }}
          className="-mr-1 grid size-6 place-items-center rounded-sm text-muted opacity-0 transition-opacity group-hover/try:opacity-100 hover:text-ink focus-visible:opacity-100 touch:-mr-3 touch:size-11 touch:opacity-100"><X size={card ? 17 : 13} /></button></div>
      <ul>{itemsFor(touch).map((k) => { const did = t.did.includes(k); return (
        <li key={k}><button type="button" data-try={k} data-did={did || undefined} onClick={() => goTo(s, k, touch)}
          className={cn("flex w-full items-start gap-2.5 py-1 text-left leading-snug text-ink-2 hover:text-ink data-did:text-muted touch:min-h-11 touch:items-center", card ? "text-[15px]" : "text-[13px]")}>
          <span aria-hidden="true" className={cn("mt-[.2em] size-3 shrink-0 rounded-full border-[1.5px] touch:mt-0", did ? "border-rest-a bg-rest-a" : "border-faint")} />
          <span>{did && <span className="sr-only">Done: </span>}{words(k, touch)}</span></button></li>); })}</ul>
    </section>
  );
}
