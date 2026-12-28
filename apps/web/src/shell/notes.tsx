import { Button, IconButton } from "@dynadoro/ui/components/button";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useCore, useShell, useStatus } from "./shell";

/** The foot of the window: what just happened, with a way back; and now and then one quiet offer. */
export function Notes() {
  const s = useShell(), core = useCore(), notes = s.ui.use((u) => u.notes), sheet = s.ui.use((u) => !!u.sheet), busy = s.ui.use((u) => u.palette) || sheet, run = core.run(), toast = run?.toast, status = useStatus();
  const [, again] = useState(0);
  useEffect(() => { const left = toast ? toast.until - Date.now() : 0; if (left > 0) { const t = setTimeout(() => again((n) => n + 1), left); return () => clearTimeout(t); } }, [toast?.until, toast]);
  const rolled = toast && toast.until > Date.now() ? toast : null, offer = status.offer;
  // Offers wait for the moment they help: hearing the end and keeping it on the phone once something runs; syncing once
  // there's something to lose; an update when nothing is running.
  const wrote = core.state.docs.some((d) => (d.updated ?? 0) > (d.created ?? 0) + 60_000);
  const moment = offer && !busy && (offer.id === "update" ? !run : offer.id === "sync" ? wrote && !run : !!run && run.phase === "running");
  const card = "pointer-events-auto flex max-w-full animate-rise items-center gap-2 rounded-lg bg-raised py-1.5 pr-1.5 pl-4 text-[13.5px] shadow-pop ring-1 ring-line-hi phone:w-full phone:text-[15px]";
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-70 flex flex-col items-center gap-2 px-4 ${sheet ? "top-[calc(var(--safe-t)+12px)]" : "bottom-[calc(var(--bar-bottom)+16px)]"}`}>
      {moment && <div className={card} role="group" aria-label="Suggestion"><span className="flex-1 py-1.5 text-pretty text-ink-2">{offer.text}</span><Button look="soft" onClick={offer.run}>{offer.label}</Button><IconButton small label="Not now" onClick={offer.dismiss}><X size={15} /></IconButton></div>}
      <div role="status" aria-live="polite" className="contents">
        {rolled && <div className={card}><span className="flex-1 py-1.5 text-ink-2">{rolled.text}</span>{rolled.action && <Button look="soft" className="bg-rest-a/14 text-rest-ink hover:bg-rest-a/22" onClick={() => s.run(rolled.action!.cmd)}>{rolled.action.label}</Button>}</div>}
        {notes.map((n) => <div key={n.id} className={card}><span className="flex-1 py-1.5 pr-2.5">{n.text}</span>{n.action && <Button look="soft" onClick={() => { s.hush(n.id); n.action!.run(); }}>{n.action.label}</Button>}</div>)}
      </div>
    </div>
  );
}
