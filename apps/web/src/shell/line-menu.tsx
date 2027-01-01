// Right-click a bullet: what you can do with its line. Each is the key's own action, so undo is the same. The Mac app's is
// lineMenu in web/app.js.
import { MenuItem, MenuLine } from "@dynadoro/ui/components/menu";
import { isMac, keyFor, pretty } from "./keys";
import { useCore, useShell } from "./shell";

export function LineItems({ docId, line, at }: { docId: string; line: number; at: DOMRect }) {
  const s = useShell(), core = useCore(), doc = core.doc(docId), l = doc && core.lines(doc)[line]; if (!doc || !l || l.type === "blank" || l.type === "code") return null;
  const op = (what: Parameters<NonNullable<NonNullable<typeof s.ledger.current>["lineOp"]>>[1]) => () => s.ledger.current?.lineOp?.(line, what), step = l.type === "task", later = (f: () => void) => () => { setTimeout(f, 60); };
  const copy = async () => { const text = core.branchPage(doc, line)?.text; if (text == null) return; try { await navigator.clipboard.writeText(text); s.say(l.kids ? "Copied, with what’s under it" : "Copied"); } catch { s.say("That couldn’t be copied"); } };
  const gone = () => { const was = core.doc(docId)?.text ?? ""; op("delete")(); const now = core.doc(docId)?.text; s.say("Deleted", { label: "Undo", run: () => { if (core.doc(docId)?.text === now) core.dispatch({ do: "pages", edits: [{ docId, text: was }] }); else s.say("The page has changed since"); } }, 7000); };
  return <>
    {step && !l.done && <MenuItem name="Start" keys={keyFor("start")} onPick={op("start")} />}
    {(step || l.type === "group" || l.type === "note") && <MenuItem name={l.done ? "Uncheck" : "Check off"} keys={pretty("mod+shift+Enter")} onPick={op("check")} />}
    <MenuLine />
    {core.lists(docId, line).length > 0 && <MenuItem name={doc.kind === "plan" ? "Move to…" : "Plan for…"} keys={keyFor("planFor")} onPick={later(() => s.ui.set({ planFor: { docId, line, at } }))} />}
    {!l.done && <MenuItem name="Pick a date…" keys="!" onPick={later(() => s.dates.pick(docId, line, at))} />}
    <MenuLine />
    <MenuItem name="Open as a page" keys={isMac ? "⌘." : "Ctrl+."} onPick={op("open")} />
    {!!l.kids && <MenuItem name={doc.folded[l.key] ? "Unfold" : "Fold"} keys={isMac ? "⌥⌘." : "Ctrl+Alt+."} onPick={op("fold")} />}
    <MenuItem name="Subline" keys={pretty("shift+Enter")} onPick={op("subline")} />
    <MenuLine />
    <MenuItem name="Copy" onPick={() => void copy()} /><MenuItem name="Duplicate" onPick={op("duplicate")} />
    <MenuItem name="Share…" onPick={() => { op("open")(); setTimeout(() => s.ui.set({ menu: "share" }), 80); }} />
    <MenuLine /><MenuItem danger name="Delete" onPick={gone} />
  </>;
}
