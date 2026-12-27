// A small timer that floats above other windows, where the browser has Document Picture-in-Picture.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { applyLook } from "./look";
import { RunCard } from "./run-card";
import { useCore, useShell, type Shell } from "./shell";

interface Pip { requestWindow(o: { width: number; height: number }): Promise<Window> }
const pip = () => (globalThis as { documentPictureInPicture?: Pip }).documentPictureInPicture;
export const hasMini = () => !!pip();
export async function toggleMini(s: Shell) {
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
  const s = useShell(), core = useCore(), w = s.ui.use((u) => u.mini), r = w && core.run(), look = core.state.settings;
  useEffect(() => { if (w) applyLook(look, w.document.documentElement); }, [w, look]);
  if (!w) return null;
  return createPortal(<main className="h-dvh bg-page">{r ? <RunCard r={r} mini /> : <div className="grid h-full place-content-center gap-1 text-center"><p className="text-[15px] font-semibold">Nothing running</p><p className="text-muted">Start a block from the page.</p></div>}</main>, w.document.body);
}
