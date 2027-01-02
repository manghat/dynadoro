// A small timer that floats above other windows: the Mac app's own window made small, or Document Picture-in-Picture in
// a browser that has it.
import { IconButton } from "@dynadoro/ui/components/button";
import { Maximize2 } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AskCard } from "./ask";
import { Clock } from "./clock";
import { keyFor } from "./keys";
import { applyLook } from "./look";
import { counting, RunCard } from "./run-card";
import { useCore, useShell, type Shell } from "./shell";

interface Pip { requestWindow(o: { width: number; height: number }): Promise<Window> }
const pip = () => (globalThis as { documentPictureInPicture?: Pip }).documentPictureInPicture;
export const hasMini = (s: Shell) => !!s.platform.mini || !!pip();
export async function toggleMini(s: Shell) {
  if (s.platform.mini) return s.platform.mini.toggle();
  const open = s.ui.get().mini; if (open) return open.close();
  const api = pip(); if (!api) return s.say("This browser can’t float a timer. Chrome and Edge can.");
  try {
    const w = await api.requestWindow({ width: 300, height: 260 });
    for (const n of document.querySelectorAll('style, link[rel="stylesheet"]')) w.document.head.append(n.cloneNode(true));
    w.document.title = "Dynadoro";
    w.addEventListener("pagehide", () => s.ui.set({ mini: null }));
    s.ui.set({ mini: w });
  } catch { s.say("The mini timer didn’t open. Try it from the View menu."); }
}
export function Mini() {
  const s = useShell(), core = useCore(), w = s.ui.use((u) => u.mini), look = core.state.settings, own = s.platform.mini;
  const small = useSyncExternalStore(own?.subscribe ?? never, own?.on ?? no);
  useEffect(() => { if (w) applyLook(look, w.document.documentElement); }, [w, look]);
  // The page is still there underneath, for when the window is its own size again.
  useEffect(() => { const app = document.getElementById("app"); if (app) app.inert = small; }, [small]);
  if (small && own) return createPortal(<main className="fixed inset-0 z-50 bg-page"><Body />
    <span className="absolute top-1.5 right-1.5"><IconButton small label="Back to the page" keys={keyFor("mini")} onClick={own.toggle}><Maximize2 size={14} /></IconButton></span></main>, document.body);
  return w && createPortal(<main className="h-dvh bg-page"><Body /></main>, w.document.body);
}
const never = () => () => {}, no = () => false;
function Body() {
  const core = useCore(), r = core.run();
  if (core.ask()) return <div className="flex h-full flex-col items-center justify-center gap-3 p-3">{r && counting(r) && <p className="max-w-full truncate text-[13px] text-muted"><Clock className="font-semibold text-ink" /> {r.title}</p>}<AskCard mini className="w-full" /></div>;
  return r ? <RunCard r={r} mini /> : <div className="grid h-full place-content-center gap-1 text-center"><p className="text-[15px] font-semibold">Nothing running</p><p className="text-muted">Start a block from the page.</p></div>;
}
