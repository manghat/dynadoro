import type { Core, Doc } from "@dynadoro/core";
import type { MenuItem } from "@dynadoro/ui/components/menu";
import { useShell, useStatus } from "./shell";

/** Why a line edited together is waiting, and what to do about it. The same words are in web/app.js. */
const pausedWhy = (p: { why: "old" | "page"; here: boolean }) => `Paused. ${p.why === "old" ? "An older version of Dynadoro changed this page, and it can’t tell where this line ends. Update Dynadoro on that Mac." : "Someone with the link to the whole page changed this line."} ${p.here ? "Check that everything under this line is meant to be shared, then resume." : "Resume it on the device that shared it."}`;
/** The line you've opened (zoomed into), or null on the page itself. */
export function openLine(core: Core, doc: Doc): number | null {
  const n = doc.zoom ? core.lines(doc).findIndex((l) => l.type !== "blank" && l.key === doc.zoom) : -1;
  return n < 0 || !core.branchPage(doc, n) ? null : n;
}
// What a page's Share and More offer: rows of a menu on a desktop, of a sheet on a phone. With a line open, Share is
// about that line and what's under it, and says so.
export function ShareItems({ doc, item: Item }: { doc: Doc; item: typeof MenuItem }) {
  useStatus(); // sharing became possible, or a link was made or ended, while this is open
  const s = useShell(), { platform, core } = s, { live } = platform, line = openLine(core, doc), on = live.shared(doc.id, line), viewed = live.viewed(doc.id, line), paused = live.paused(doc.id, line), L = core.lines(doc);
  return <>
    <p className="px-2.5 pt-1.5 pb-1 text-[12px] text-pretty text-muted touch:px-3 touch:text-[13.5px]">{line == null ? "Sharing the whole page" : <>Sharing <b className="font-semibold text-ink-2">{core.branchPage(doc, line)?.name}</b> and what’s under it, not the rest of the page</>}</p>
    {paused ? <><p className="px-2.5 pt-1 pb-1.5 text-[12px] text-pretty text-muted touch:px-3 touch:text-[13.5px]">{pausedWhy(paused)}</p>{paused.here && <Item name="Resume" sub="Everything under this line now is shared" onPick={() => void live.resume(doc.id, line!)} />}<Item name="Stop sharing" sub="The live link ends" onPick={() => void live.stop(doc.id, line)} /></>
      : on ? <><Item name="Copy live link" sub={`${line == null ? "This page" : "This line"} is shared. Changes go both ways`} onPick={() => void live.share(doc.id, line)} /><Item name="Stop sharing" sub="The live link stops updating" onPick={() => void live.stop(doc.id, line)} /></>
      : live.available && <Item name="Edit together" sub="A live link. Changes go both ways" onPick={() => void live.share(doc.id, line)} />}
    {(viewed || live.available) && <Item name={viewed ? "Copy view-only link" : "View only"} sub="They see your changes, and can’t edit" onPick={() => void live.shareView(doc.id, line)} />}
    {viewed && <Item name="End view-only link" sub="It stops opening" onPick={() => void live.stopView(doc.id, line)} />}
    <Item name="Send a copy" sub="They get their own. Later edits stay apart" onPick={() => void platform.sendCopy(doc.id, line)} />
    {line == null && live.lines(doc.id).map((n) => L[n] && <Item key={n} name={`“${L[n].title}” is shared too`} sub={live.paused(doc.id, n) ? "Paused. Open it to look, then resume" : `${live.shared(doc.id, n) ? "Edited together" : "View only"}. Open it to copy or end its link`} onPick={() => s.openPage(doc.id, { at: L[n]!.key })} />)}
  </>;
}
export function PageItems({ doc, item: Item }: { doc: Doc; item: typeof MenuItem }) {
  const s = useShell(), p = s.core.summary(doc), began = doc.kind === "plan" ? p.running : p.frac > 0;
  return <>
    <Item name={s.core.state.settings.guide ? "Hide how this works" : "How this works"} onPick={() => { const on = !s.core.state.settings.guide; s.set({ guide: on }); s.ui.set({ sheet: null }); if (on) setTimeout(() => document.getElementById("guide")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }} />
    <Item name="Export as Markdown" onPick={() => void s.platform.exportPages(doc.id)} />
    {began && <Item name={doc.kind === "plan" ? "Restart plan" : "Reset progress"} sub={doc.kind === "plan" ? "From the top" : "Logged pomodoros go back to none"} onPick={() => { s.ui.set({ sheet: null }); s.run({ do: doc.kind === "plan" ? "restartPlan" : "resetPlan", docId: doc.id }); }} />}
    <Item danger name="Delete page" onPick={() => { s.ui.set({ sheet: null }); s.deletePage(doc.id); }} />
  </>;
}
