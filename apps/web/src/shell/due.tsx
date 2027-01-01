// Dates beside a page: a project's due date by its title, what came due under Today, and a fresh start to the day.
import { Days, chipOf, cutDates, type Doc } from "@dynadoro/core";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useCore, useShell } from "./shell";

const Flag = () => <svg className="dd-flag" viewBox="0 0 9 10" aria-hidden="true"><path d="M1 0v10M1 1h7L6 3.5 8 6H1" fill="currentColor" stroke="currentColor" strokeWidth="1" /></svg>;
const TAP = "touch:min-h-11 touch:px-3";
export function DueChip({ doc }: { doc: Doc }) {
  const s = useShell(), E = s.core.dates; E.index(); const x = doc.kind === "project" ? E.X(doc.id) : undefined; if (!x) return null;
  const pick = (e: React.MouseEvent) => s.dates.pick(doc.id, null, e.currentTarget.getBoundingClientRect());
  if (x.by == null) return E.leaves(x).length ? <button type="button" className={`dd-chip add ${TAP}`} onClick={pick}><Flag />Add a due date</button> : null;
  const v = E.verdict(x);
  return <span className="inline-flex flex-wrap items-center gap-2"><button type="button" className={`dd-chip by${v.tone === "warn" ? " warn" : ""} ${TAP}`} title={`Due ${Days.dayFull(x.by)}. Click to change`} onClick={pick}><Flag />by {E.name(x.by)}</button>
    <span className={`dd-say ${v.tone}`}>{v.text}</span>{v.lay && !E.plan && <button type="button" className={`dd-pill ${TAP}`} onClick={() => s.dates.ledger.lay(doc.id)}>Lay it out</button>}</span>;
}

/** An opened line's dates, by its heading. */
export function LineDates({ doc }: { doc: Doc }) {
  const s = useShell(), E = s.core.dates, l = s.core.lines(doc).find((x) => x.type !== "blank" && x.key === doc.zoom), raw = l?.dates ? doc.text.split("\n")[l.line]! : ""; if (!l || !raw) return null;
  E.index(); const own = s.core.tokens(raw, doc.kind, l).filter((t) => /^hl-date\b/.test(t.cls)); if (!own.length || !cutDates(raw)[1]) return null;
  return <span className="flex flex-wrap gap-2 py-1">{own.map((t) => { const c = chipOf(E, doc.id, l.line, raw.slice(t.from, t.to)); return <button key={t.from} type="button" className={`${c.cls.replace("hl-date", "dd-chip")} ${TAP}`} title={`${c.title ? `${c.title}. ` : ""}Click to change`} onClick={(e) => s.dates.pick(doc.id, l.line, e.currentTarget.getBoundingClientRect())}>{c.k === "by" && <Flag />}{c.label}</button>; })}</span>;
}
/** Under Today: work whose day has come, offered and never written in until you take it. */
export function CameDue({ on }: { on: boolean }) {
  const s = useShell(), box = useRef<HTMLDivElement>(null), here = s.dates.store.use((x) => x.here);
  useEffect(() => { if (!here) void s.dates.load(); }, [s, here]);
  useLayoutEffect(() => { const ui = here ? s.dates.ui : null; if (!ui) return; ui.arrivals(box.current, on); return () => ui.arrivals(null, false); }, [s, here, on]);
  return <div ref={box} />;
}

/** The day this page was last left over from, so the offer stays once you start writing. */
const leftover = { id: "", day: "" };
export function FreshDay({ doc }: { doc: Doc }) {
  const s = useShell(), core = useCore(), day = s.dates.store.use((x) => x.day), run = core.run();
  if (doc.id !== core.todayPlan()?.id || (run?.docId === doc.id && run.phase !== "done")) return null;
  if (doc.updated && new Date(doc.updated).toLocaleDateString("en-CA") < day) { leftover.id = doc.id; leftover.day = day; }
  const text = leftover.id === doc.id && leftover.day === day ? core.freshText(doc) : null; if (text == null) return null;
  const go = () => {
    const was = doc.text; leftover.id = ""; s.run({ do: "text", docId: doc.id, text });
    s.say("A fresh day", { label: "Undo", run: () => { if (core.doc(doc.id)?.text !== text) return s.say("The page has changed since. Undo on the page takes it back."); s.run({ do: "text", docId: doc.id, text: was }); } });
  };
  return <button type="button" className={`dd-pill ${TAP}`} title="Clears what’s checked off. Steps with a day of their own come due again." onClick={go}>Start a fresh day</button>;
}
