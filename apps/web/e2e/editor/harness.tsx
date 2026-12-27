// The real editor on the real core, with the shell's part played by a few lines: it sets the zoom it's asked for and keeps
// a log of the rest. Specs drive it through `window.api`.
import { createCore, type Core, type Doc, type RowPart } from "@dynadoro/core";
import { useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "@dynadoro/ui/globals.css";
import { Ledger } from "../../src/editor";
import type { LedgerHandle, LedgerProps } from "../../src/shell/ports";
import "./harness.css";

const log: unknown[][] = [], coarse = matchMedia("(pointer: coarse)").matches; document.documentElement.dataset.size = innerWidth < 700 ? "phone" : "desktop"; document.documentElement.toggleAttribute("data-touch", coarse);
let root: ReturnType<typeof createRoot> | null = null, core: Core, handle: LedgerHandle | null = null, setProps: (p: Partial<LedgerProps>) => void = () => {}, beat = 0;
/** A block that looks like it's running, for pictures, until the core has its timer. Everything else is the real thing. */
function pretend(core: Core, line: number): Core {
  const act = (cmd: "restartBlock" | "add5" | "done" | "skip", label: string, title: string, icon?: "restart" | "skip" | "check"): Extract<RowPart, { k: "action" }> => ({ k: "action", cmd: { do: cmd }, label, title, icon });
  const parts: RowPart[] = [{ k: "clock", suffix: " left" }, { k: "controls", paused: false, lastMinute: false, actions: [act("restartBlock", "", "Restart this block", "restart"), act("add5", "+5", "5 more minutes"), act("done", "", "Done, check it off", "check"), act("skip", "", "Finish this block", "skip")] }];
  return { ...core, get version() { return core.version; }, get state() { return core.state; }, clock: () => ({ text: "31:07", remainingMs: 1867000, frac: 0.31 }), rows: (d) => core.rows(d).map((r, i) => (i === line ? { parts, cls: "now", band: "now" } : r)), marks: (d) => core.marks(d).map((m, i) => (i === line ? "ln-now" : m)) };
}
function Host({ core, first }: { core: Core; first: Partial<LedgerProps> }) {
  const [p, set] = useState(first); setProps = (n) => flushSync(() => set((o) => ({ ...o, ...n })));
  useSyncExternalStore(core.subscribe, () => core.version);
  const doc = core.doc(core.state.current)!, tell = (what: string) => (...a: unknown[]) => { log.push([what, ...a]); };
  return <Ledger ref={(h) => { handle = h; }} core={core} doc={doc} touch={coarse} onOpenLink={tell("link")} onOpenTag={tell("tag")} onPlanFor={tell("planFor")} onResult={tell("result")} onZoom={(key) => { log.push(["zoom", key]); core.dispatch({ do: "zoom", docId: doc.id, key }); }} {...p} />;
}
const api = {
  log, async load(docs: Partial<Doc>[], o: { settings?: object; props?: Partial<LedgerProps>; theme?: string; running?: number } = {}) {
    root?.unmount(); clearInterval(beat); log.length = 0; scrollTo(0, 0); document.documentElement.dataset.theme = o.theme ?? "dark";
    const full = docs.map((d, i) => ({ id: `d${i}`, kind: "plan", name: `Page ${i}`, text: "", progress: {}, took: {}, folded: {}, zoom: null, created: 1, updated: 1, file: null, meta: [], ...d }));
    core = createCore({ v: 4, docs: full, current: "d0", settings: o.settings ?? {} }, { now: Date.now }); if (o.running != null) core = pretend(core, o.running);
    beat = window.setInterval(() => core.tick(), 250);
    root = createRoot(document.getElementById("app")!); flushSync(() => root!.render(<Host core={core} first={o.props ?? {}} />));
    await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },
  get core() { return core; }, get ledger() { return handle!; }, props: (p: Partial<LedgerProps>) => setProps(p), text: () => core.doc(core.state.current)!.text,
};
declare global { interface Window { api: typeof api } }
window.api = api;
