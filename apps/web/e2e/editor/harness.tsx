import type { Core, Doc } from "@dynadoro/core";
import { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Ledger, type LedgerHandle, type LedgerProps } from "../../src/editor";
import { makeCore } from "./core";
import "./tokens.css";

const log: unknown[] = []; let root: ReturnType<typeof createRoot> | null = null; let core: Core, handle: LedgerHandle | null = null, setProps: (p: Partial<LedgerProps>) => void = () => {};
function Host({ core, first }: { core: Core; first: Partial<LedgerProps> }) {
  const [p, set] = useState(first); setProps = (n) => flushSync(() => set((o) => ({ ...o, ...n })));
  useSyncExternalStore(core.subscribe, () => core.version);
  const doc = core.doc(core.state.current)!;
  return <Ledger ref={(h) => { handle = h; }} core={core} doc={doc} onOpen={(x) => log.push(["open", x])} onNote={(x) => log.push(["note", x])} onKeyboard={(x) => log.push(["keyboard", x])} onTag={(tag) => { log.push(["tag", tag]); set((o) => ({ ...o, tag })); }} {...p} />;
}
const api = {
  log, async load(docs: Partial<Doc>[], o: { settings?: object; props?: Partial<LedgerProps>; theme?: string } = {}) {
    root?.unmount(); document.querySelectorAll("iframe").forEach((f) => f.remove()); log.length = 0; if (o.theme) document.documentElement.dataset.theme = o.theme;
    core = await makeCore(docs); if (o.settings) core.dispatch({ do: "set", settings: o.settings });
    root = createRoot(document.getElementById("app")!); flushSync(() => root!.render(<Host core={core} first={o.props ?? {}} />));
    await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },
  get core() { return core; }, get ledger() { return handle!; }, props: (p: Partial<LedgerProps>) => setProps(p),
};
declare global { interface Window { api: typeof api } }
window.api = api;
