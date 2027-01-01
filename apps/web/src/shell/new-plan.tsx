// New plan: asks what it's for. Most of the time a day is what someone is after, and a day needs no page: a date on the line
// puts it in Ahead. A name that is a day offers that; nothing is refused. The Mac app's is askPlan in web/app.js.
import { Days, type Core } from "@dynadoro/core";
import { Dialog } from "@dynadoro/ui/components/base";
import { Button } from "@dynadoro/ui/components/button";
import { useState } from "react";
import { pageName } from "./places";
import { useCore, useShell } from "./shell";

export type PlanSay = { say: string; go: string; docId?: string };
export function planSay(core: Core, name: string): PlanSay | null {
  const q = name.trim(), t = q.toLowerCase().replace(/\s+/g, " "); if (!t) return null;
  const had = core.state.docs.find((d) => d.kind === "plan" && pageName(d).toLowerCase() === t); if (had) return { say: `You have a plan called ${pageName(had)} already.`, go: "Open it", docId: had.id };
  core.dates.index(); const wk = /^(this|next) (week|month)(end)?$|^weekend$/.test(t), r = t.length > 2 ? core.dates.read(q) : null;
  if (!wk && (!r || r.d == null || r.clear || r.every || r.timeOnly)) return null;
  const n = !wk && r?.d != null ? core.dates.load(r.d) : 0, day = wk ? q[0]!.toUpperCase() + q.slice(1) : Days.dayFull(r!.d!);
  return { say: `${day} is in Ahead already${n ? `, with ${Days.P(n)} on it` : ""}. Type ! and the day on any line to put it there.`, go: "Open Ahead" };
}
export function NewPlan() {
  const s = useShell(), on = s.ui.use((u) => u.newPlan), [was, set] = useState(on), [nth, next] = useState(0), close = () => s.ui.set({ newPlan: false });
  // Opened again while it's still fading out, it's the same popup: without a new key the last name would be in it.
  if (on !== was) { set(on); if (on) next(nth + 1); }
  return (
    <Dialog.Root open={on} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-60 w-[min(420px,calc(100vw-32px))] -translate-1/2 rounded-xl bg-surface p-6 shadow-pop ring-1 ring-line-hi outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"><Ask key={nth} close={close} /></Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Ask({ close }: { close(): void }) {
  const s = useShell(), core = useCore(), [q, set] = useState(""), name = q.trim(), is = planSay(core, q), day = is && !is.docId, mine = core.side.plans().top.length;
  const make = () => { close(); s.newPage("plan", name.slice(0, 60), undefined, false, { list: true }); requestAnimationFrame(() => s.ledger.current?.focus("end")); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!name) return; if (!is) return make(); close(); if (is.docId) s.openPage(is.docId); else s.openAhead(); }}>
      <Dialog.Title className="text-[18px] font-semibold tracking-[-.02em]">What’s the plan for?</Dialog.Title>
      <input autoFocus aria-label="Name" value={q} onChange={(e) => set(e.target.value)} maxLength={60} placeholder="Lisbon trip, errands" spellCheck={false} autoComplete="off" enterKeyHint="done" className="mt-3 h-10 w-full rounded-md bg-tint/5 px-3 ring-1 ring-line outline-none ring-inset placeholder:text-muted focus:ring-focus-b/50 touch:h-12" />
      <Dialog.Description aria-live="polite" className="mt-3 min-h-[3.1em] text-pretty text-ink-2">{is ? is.say : name ? "It stays at the top, and you can send lines to it. Once it’s done it tidies itself away." : `For a certain day you don’t need one: type ! and the day on any line, and it’s in Ahead.${mine > 4 ? ` You have ${mine} plans at the top now.` : ""}`}</Dialog.Description>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><Button type="button" look="quiet" onClick={day ? make : close}>{day ? "Make a plan anyway" : "Not now"}</Button><Button type="submit" look="primary" disabled={!name}>{is ? is.go : "Make the plan"}</Button></div>
    </form>
  );
}
