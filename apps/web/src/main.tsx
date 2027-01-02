import { createRoot } from "react-dom/client";
import "@dynadoro/ui/globals.css";
import { Ledger } from "./editor";
import { createPlatform } from "./platform";
import { Frame } from "./shell/frame";
import { keepLook } from "./shell/look";
import { Places } from "./shell/router";
import { createShell, ShellContext } from "./shell/shell";
import { markSize } from "./shell/size";

async function open() {
  // A page sent as a link, or coming back from signing in. Out of the address first, so a reload doesn't do it twice.
  const take = (at = "") => { const m = location.hash.match(/^#(p|auth)=(.+)$/); if (m) history.replaceState(null, "", location.pathname + location.search + at); return m; };
  const link = take();
  markSize();
  const platform = await createPlatform(), shell = createShell(platform, Ledger);
  keepLook(platform.core);
  const follow = async (m: RegExpMatchArray, was?: string) => { const to = await platform.openLink(m[1] as "p" | "auth", m[2]!); if (to.docId) shell.openPage(to.docId, { replace: shell.history.location.href === was }); else if (to.view) shell.openView(to.view, shell.history.location.href === was); else if (to.settings) shell.openSettings(to.settings); };
  // Opened while this is running. `popstate` comes before `hashchange`, and the history would take the link for a place that
  // isn't there. So the address goes back to where you are before it looks, and the page then takes that step's place.
  addEventListener("popstate", () => { const was = shell.history.location.href, m = take(`#${was}`); if (m) void follow(m, was); }, true);
  const isPop = new URLSearchParams(location.search).get("view") === "pop";
  const root = createRoot(document.getElementById("app")!);
  if (isPop) {
    const { PopShell } = await import("./shell/pop");
    root.render(<ShellContext value={shell}><PopShell /></ShellContext>);
  } else {
    root.render(<ShellContext value={shell}><Frame><Places /></Frame></ShellContext>);
    if (link) void follow(link);
  }
  platform.drawn?.();
}
void open();
