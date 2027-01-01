// Android's Back closes what's open over the page before it goes anywhere, as in any app there. Chrome tells us through
// CloseWatcher, which works even from the first place you opened. Everywhere else Back is a step in the history, and the
// step is refused while something is open.
import type { RouterHistory } from "@tanstack/react-router";
import type { Shell } from "./shell";
import { size } from "./size";

interface Watcher extends EventTarget { destroy(): void }
type Ui = Shell["ui"];

const android = /Android/.test(navigator.userAgent);
const top = (ui: Ui) => { const u = ui.get(); return u.newPlan ? { newPlan: false } : u.folders ? { folders: null } : u.side ? { side: null } : u.menu ? { menu: null } : u.planFor ? { planFor: null } : u.keys ? { keys: false } : u.palette ? { palette: false } : u.sheet ? { sheet: null } : null; };
export function closeOnBack(ui: Ui, history: RouterHistory) {
  let watcher: Watcher | null = null, unblock: (() => void) | null = null;
  const close = () => { const t = top(ui); if (t) ui.set(t); };
  const look = () => {
    const open = !!top(ui), Watch = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    if (open && !unblock) {
      unblock = history.block({ enableBeforeUnload: false, blockerFn: ({ action }) => { if (action !== "BACK" || !top(ui)) return false; close(); return true; } });
      // Nothing to refuse at the first place: without CloseWatcher, Back would leave the app. One spare step holds it.
      if (!Watch && android && !history.location.state.__TSR_index) history.push(history.location.href, undefined, { ignoreBlocker: true });
    } else if (!open && unblock) { unblock(); unblock = null; }
    // Sheets bring their own watcher (Base UI's drawer); its dialogs and menus don't. Only on Android: on a computer it
    // would answer Esc too, which these already do.
    const u = ui.get(), ours = !!u.menu || !!u.side || !!u.folders || u.newPlan || u.palette || u.keys || (!!u.planFor && size() !== "phone");
    if (ours && !watcher && Watch && android) { const w = (watcher = new Watch()); w.addEventListener("close", () => { if (watcher !== w) return; watcher = null; close(); look(); }); }
    else if (!ours && watcher) { const w = watcher; watcher = null; w.destroy(); }
  };
  ui.subscribe(look);
}
