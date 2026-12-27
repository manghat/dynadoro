import type { Doc } from "@dynadoro/core";
import type { MenuItem } from "@dynadoro/ui/components/menu";
import { useState } from "react";
import { useShell } from "./shell";

// What a page's Share and More offer: rows of a menu on a desktop, of a sheet on a phone.
export function ShareItems({ doc, item: Item }: { doc: Doc; item: typeof MenuItem }) {
  const { platform } = useShell(), { live } = platform, on = live.shared(doc.id);
  return <>
    {on ? <><Item name="Copy live link" sub="This page is shared. Changes go both ways" onPick={() => void live.share(doc.id)} /><Item name="Stop sharing" sub="The link stops updating" onPick={() => void live.stop(doc.id)} /></>
      : live.available && <Item name="Edit together" sub="A live link. Changes go both ways" onPick={() => void live.share(doc.id)} />}
    <Item name="Send a copy" sub="They get their own. Later edits stay apart" onPick={() => void platform.sendCopy(doc.id)} />
  </>;
}
export function PageItems({ doc, item: Item }: { doc: Doc; item: typeof MenuItem }) {
  const s = useShell(), p = s.core.summary(doc), [sure, setSure] = useState(false), began = doc.kind === "plan" ? p.running : p.frac > 0;
  return <>
    <Item name={s.core.state.settings.guide ? "Hide how this works" : "How this works"} onPick={() => { const on = !s.core.state.settings.guide; s.set({ guide: on }); s.ui.set({ sheet: null }); if (on) setTimeout(() => document.getElementById("guide")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }} />
    <Item name="Export as Markdown" onPick={() => void s.platform.exportPages(doc.id)} />
    {began && <Item stay={!sure} name={sure ? "Sure? Press again" : doc.kind === "plan" ? "Restart plan" : "Reset progress"} sub={doc.kind === "plan" ? "From the top" : "Logged pomodoros go back to none"} onPick={() => { if (!sure) return setSure(true); setSure(false); s.ui.set({ sheet: null }); s.run({ do: doc.kind === "plan" ? "restartPlan" : "resetPlan", docId: doc.id }); }} />}
    <Item danger name="Delete page" onPick={() => { s.ui.set({ sheet: null }); s.deletePage(doc.id); }} />
  </>;
}
