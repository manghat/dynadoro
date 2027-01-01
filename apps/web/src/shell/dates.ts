// Dates around the page (docs/PRODUCT.md "Dates"): the picker, Lay it out, Ahead and what came due. This is the small part
// that's always here; the drawing (dates-ui.ts) comes after the page. What a date means is the core's.
import type { Command, CommandResult, Core, Dated, Doc, Settings } from "@dynadoro/core";
import type { InlineDate, LedgerDates } from "./ports";
import { pageName } from "./places";
import { createStore } from "./store";

/** What web/dates/ui.js asks for, and what it gives back. */
export interface DatesHost {
  pomo(): number; settings(): Settings; set(p: Partial<Settings>): void; say(text: string, label?: string, fn?: () => void): void; docs(): Doc[];
  write(list: { doc: Doc; text: string; meta?: string[] }[]): void; open(doc: Doc, line: number | null): void; plan(docId: string, line: number): boolean; check(docId: string, line: number): void;
  /** The plans that aren't a day, and putting a step on one. */
  plans(): { i: number; name: string; mins: number }[]; onPlan(): (x: Dated) => boolean; toPlan(docId: string, line: number, i: number): boolean; openPlan(i: number): void;
  up(): void; laid(): void;
}
export interface DatesUI {
  draw(): void; key(e: KeyboardEvent): boolean; startLay(id: string): void; open(ids: string[], o: { anchor: DOMRect; q?: string }): boolean; close(): void; isOpen(): boolean; inline(): boolean;
  ahead(box: HTMLElement | null): void; arrivals(box: HTMLElement | null, on: boolean): void; focusArrivals(): boolean; typing(id: string, q: string, side: InlineDate): void; dueQ(x: Dated): string;
}
interface Needs {
  core: Core; dispatch(cmd: Command): CommandResult; say(text: string, action?: { label: string; run(): void }): void;
  openPage(docId: string, line?: number): void; /** something is open over the page, with keys of its own */ busy(): boolean; focusPage(): void; again(): void;
}
const isoNow = () => new Date().toLocaleDateString("en-CA");
export type ShellDates = ReturnType<typeof createDates>;

export function createDates({ core, dispatch, say, openPage, busy, focusPage, again }: Needs) {
  const store = createStore<{ here: boolean; day: string }>({ here: false, day: isoNow() });
  let ui: DatesUI | null = null, coming: Promise<DatesUI | null> | null = null, typed: { id: string; q: string; side: InlineDate } | null = null;
  const sorry = () => say("That didn’t open. Check your connection and try again");
  const load = () => (coming ??= import("./dates-ui").then(({ make }) => {
    ui = make(core.dates, {
      pomo: () => core.state.settings.pomo, settings: () => core.state.settings, set: (settings) => { dispatch({ do: "set", settings }); }, docs: () => core.state.docs,
      say: (text, label, fn) => say(text, label && fn ? { label, run: fn } : undefined),
      write: (list) => { dispatch({ do: "pages", edits: list.map(({ doc, text, meta }) => ({ docId: doc.id, text, meta: meta ?? [] })) }); },
      open: (doc, line) => openPage(doc.id, line ?? undefined),
      plan: (docId, line) => { const was = core.todayPlan()?.text ?? ""; dispatch({ do: "planFor", docId, line, list: 0 }); const now = core.todayPlan(); return !!now && now.text !== was; },
      check: (docId, line) => { dispatch({ do: "check", docId, lines: [line] }); },
      plans: () => core.state.settings.planFor.flatMap((x, i) => { const d = core.listDoc(x); return !i || (d && core.side.rests(d)) ? [] : [{ i, name: d ? pageName(d) : x.name, mins: d ? core.side.facts()(core.side.node(d.id)!).mins : 0 }]; }),
      onPlan: () => { const on = core.planned(); return (x) => (on.get(`${x.doc.id}\u0000${x.key}`)?.i ?? 0) > 0; },
      toPlan: (docId, line, i) => { const x = core.state.settings.planFor[i], on = x && core.listDoc(x), from = core.doc(docId), l = from && core.lines(from)[line]; if (on && from && (on.id === docId || (l && [...core.planned()].find(([k]) => k.startsWith(from.id) && k.slice(from.id.length + 1) === l.key)?.[1].plan === on))) return true; const at = () => { const x = core.state.settings.planFor[i], d = x && core.listDoc(x); return d?.text ?? ""; }, was = at(); dispatch({ do: "planFor", docId, line, list: i }); return at() !== was; },
      openPlan: (i) => { const x = core.state.settings.planFor[i], d = x && core.listDoc(x); if (d) openPage(d.id); else say("Nothing on it yet. Drop a step here to start it."); },
      up: focusPage, laid: again,
    });
    store.set({ here: true }); if (typed) ui.typing(typed.id, typed.q, typed.side); return ui;
  }, () => { coming = null; return null; }));
  const withUI = (fn: (ui: DatesUI) => void) => { if (ui) fn(ui); else void load().then((u) => (u ? fn(u) : sorry())); };

  // Every key goes by the picker, Ahead and Lay it out first; they say when it was theirs.
  document.addEventListener("keydown", (e) => {
    if (!ui || e.defaultPrevented || busy()) return; const side = ui.inline() ? typed?.side : null; if (!ui.key(e)) return;
    e.preventDefault(); e.stopPropagation(); if (side && e.key === "Escape" && !ui.isOpen()) side.off();
  }, true);
  let frame = 0;
  core.subscribe((why) => { if (why !== "tick" && ui && !frame) frame = requestAnimationFrame(() => { frame = 0; ui?.draw(); }); });

  /** Repeating lines come back when their day does: when the app opens, and when the date changes under it. */
  function comeRound() {
    core.dates.index(); const due = core.dates.comeRound();
    if (due.length) dispatch({ do: "comeRound", pages: due.map((p) => ({ docId: p.doc.id, text: p.text, keys: p.keys })) });
  }
  function newDay() { const day = isoNow(); if (day === store.get().day) return; comeRound(); store.set({ day }); ui?.draw(); again(); }
  comeRound(); setInterval(newDay, 20_000); document.addEventListener("visibilitychange", newDay); addEventListener("focus", newDay);

  const ledger: LedgerDates = {
    typing(id, q, side) { typed = { id, q, side }; if (ui) ui.typing(id, q, side); else void load(); },
    stop() { typed = null; if (ui?.inline()) ui.close(); },
    open: (ids, at) => withUI((u) => u.open(ids, at)),
    lay: (docId, line) => withUI((u) => { core.dates.index(); const x = line == null ? core.dates.X(docId) : core.dates.at(docId, line); if (x) u.startLay(x.id); }),
  };
  return {
    store, load, get ui() { return ui; }, ledger,
    /** A line's date, or a whole page's due date, in the picker. */
    pick(docId: string, line: number | null, anchor: DOMRect) { core.dates.index(); const x = line == null ? core.dates.X(docId) : core.dates.at(docId, line); if (x) withUI((u) => u.open([x.id], { anchor, ...(line == null ? { q: u.dueQ(x) } : {}) })); },
    /** How many things came due and aren't on today's plan. */
    came: () => { core.dates.index(); return core.dates.arrivals().length; },
  };
}
