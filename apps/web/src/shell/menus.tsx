import type { Doc } from "@dynadoro/core";
import { IconButton } from "@dynadoro/ui/components/button";
import { Menu, MenuItem, MenuLine, MenuSwitch } from "@dynadoro/ui/components/menu";
import { Ellipsis, Share, SlidersHorizontal } from "lucide-react";
import { openLine, PageItems, ShareItems } from "./items";
import { keyFor } from "./keys";
import { hasMini } from "./mini";
import { useCore, useShell, useStatus } from "./shell";
import { command } from "./use-keys";

/** Which menu is open is the shell's to know, so Back can close it (closing.ts). */
function useMenu(id: "share" | "more" | "view") { const s = useShell(), open = s.ui.use((u) => u.menu === id); return { open, onOpenChange: (on: boolean) => { if (on) s.ui.set({ menu: id }); else if (s.ui.get().menu === id) s.ui.set({ menu: null }); } }; }
export function PageMenus({ doc }: { doc: Doc }) {
  const s = useShell(), more = useMenu("more");
  return <>
    <ShareMenu doc={doc} />
    <Menu label="This page" {...more} trigger={<IconButton label="More for this page"><Ellipsis size={18} /></IconButton>}><MenuItem name="Plan a line for…" keys={keyFor("planFor")} sub="Today, Someday or another day" onPick={() => command(s, "planFor")} /><MenuLine /><PageItems doc={doc} item={MenuItem} /></Menu>
  </>;
}
export function ShareMenu({ doc }: { doc: Doc }) {
  useStatus(); // a link was made or ended
  const { core, platform: { live } } = useShell(), share = useMenu("share"), line = openLine(core, doc), on = live.shared(doc.id, line) || (line == null && live.lines(doc.id).some((n) => live.shared(doc.id, n))), viewed = live.viewed(doc.id, line) || (line == null && !!live.lines(doc.id).length);
  return <Menu label="Share" {...share} trigger={<IconButton label={on ? "Shared: changes go both ways" : viewed ? "Shared, view only" : line == null ? "Share this page" : "Share this line"} className={on || viewed ? "text-focus-ink" : ""}><Share size={17} strokeWidth={1.8} /></IconButton>}><ShareItems doc={doc} item={MenuItem} /></Menu>;
}
export function ViewMenu() {
  const s = useShell(), set = useCore().state.settings, view = useMenu("view");
  return (
        <Menu label="View" {...view} trigger={<IconButton label="View" className={set.hideDone || set.focusMode ? "text-focus-ink" : ""}><SlidersHorizontal size={18} strokeWidth={1.8} /></IconButton>}>
          <MenuSwitch name="Hide done lines" sub="Checked lines leave the page" keys={keyFor("hideDone")} on={set.hideDone} onChange={(on) => s.run({ do: "hideDone", on })} />
          <MenuSwitch name="Focus mode" sub="Dims all but the running step" keys={keyFor("focusMode")} on={set.focusMode} onChange={(on) => s.run({ do: "focusMode", on })} />
          <MenuLine />
          {hasMini(s) && <MenuItem name="Mini timer" sub="Floats above other windows" keys={keyFor("mini")} onPick={() => command(s, "mini")} />}
          <MenuItem name="Go to anything" keys={keyFor("palette")} onPick={() => command(s, "palette")} /><MenuItem name="Keyboard shortcuts" keys={keyFor("keys")} onPick={() => command(s, "keys")} />
        </Menu>
  );
}
