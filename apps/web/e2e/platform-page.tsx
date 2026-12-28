// A bare page over the real platform, for e2e/platform*.spec.ts: a textarea, the page list and my Settings rows. It keeps
// those tests about saving and syncing, whatever the shell looks like that week.
import "@dynadoro/ui/globals.css";
import { Group } from "@dynadoro/ui/components/settings";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { createPlatform } from "../src/platform";

const q = new URLSearchParams(location.search);
if (q.get("theme")) document.documentElement.dataset.theme = q.get("theme")!;
if (q.has("phone")) { document.documentElement.dataset.size = "phone"; document.documentElement.dataset.touch = ""; }
const link = /^#(p|auth)=(.+)$/.exec(location.hash); if (link) history.replaceState(null, "", location.pathname + location.search);
const platform = await createPlatform(), { core, SyncSettings, DeviceSettings } = platform, notes: string[] = [];
const go = (docId: string) => core.dispatch({ do: "select", docId });
platform.attach({ say: (t) => { notes.push(t); }, goToRun() { notes.push("run"); }, openPage: go, openSettings() {}, celebrate() {}, cue() {} });
Object.assign(window, { P: platform, notes });

function Page() {
  useSyncExternalStore(core.subscribe, () => core.version);
  const s = core.state, d = core.doc(s.current)!;
  return (
    <main className="mx-auto flex max-w-170 flex-col gap-4 p-4">
      <nav className="flex flex-wrap gap-2">{s.docs.map((x) => <button key={x.id} aria-current={x.id === d.id} onClick={() => go(x.id)}>{x.name || "Untitled"}</button>)}</nav>
      <textarea aria-label="Page" rows={5} className="rounded-md bg-tint/5 p-3 font-mono" value={d.text} onChange={(e) => core.dispatch({ do: "text", docId: d.id, text: e.target.value })} />
      <Group><SyncSettings /></Group>
      <Group><DeviceSettings /></Group>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<Page />);
if (link) void platform.openLink(link[1] as "p" | "auth", link[2]!).then((r) => { if (r.docId) go(r.docId); });
