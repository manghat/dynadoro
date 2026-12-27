import { createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import "@dynadoro/ui/globals.css";
import { routeTree } from "./routeTree.gen";
import { keepLook } from "./shell/look";
import { createShell, ShellContext } from "./shell/shell";
import { markSize } from "./shell/size";
// Stand-ins until src/editor and src/platform are merged: swap these for theirs.
import { StandinLedger as Ledger } from "./shell/standin/ledger";
import { createPlatform } from "./shell/standin/platform";
import "./shell/standin/tokens.css";

async function open() {
  // A page sent as a link, or coming back from signing in. Out of the address first, so a reload doesn't do it twice.
  const take = () => { const m = location.hash.match(/^#(p|auth)=(.+)$/); if (m) history.replaceState(null, "", location.pathname + location.search); return m; };
  const link = take();
  markSize();
  const platform = await createPlatform(), shell = createShell(platform, Ledger);
  keepLook(platform.core);
  const router = createRouter({ routeTree, history: shell.history, scrollRestoration: false });
  shell.use(router);
  const follow = async (m: RegExpMatchArray) => { const to = await platform.openLink(m[1] as "p" | "auth", m[2]!); if (to.docId) shell.openPage(to.docId); else if (to.settings) shell.openSettings(to.settings); };
  addEventListener("hashchange", (e) => { const m = take(); if (m) { e.stopImmediatePropagation(); void follow(m); } }, true);
  createRoot(document.getElementById("app")!).render(<ShellContext value={shell}><RouterProvider router={router} /></ShellContext>);
  if (link) void follow(link);
}
declare module "@tanstack/react-router" { interface Register { router: ReturnType<typeof createRouter<typeof routeTree>> } }
void open();
