import { useEffect } from "react";
import { keyOf, pageNumber, type KeyId } from "./keys";
import { toggleMini } from "./mini";
import { useShell, type Shell } from "./shell";
import { shelf } from "./side";
import { size } from "./size";

export const PALETTE_FIELD = "Go to a page, a line or a command";

export function command(s: Shell, id: KeyId): void {
  const { core, ui } = s, run = core.run(), u = ui.get();
  switch (id) {
    case "start": return s.start();
    case "toggle": case "done": case "skip": case "add5": if (run) s.run({ do: id }); return;
    case "end": if (run) s.end(); return;
    case "show": if (!s.goToAsk()) s.goToRun(); return;
    case "mini": return void toggleMini(s);
    case "planFor": { if (u.map) { const { at } = s.side.ui.get(), el = s.side.tree.current?.querySelector("[data-at]"); return at && el ? s.side.menu(at, el.getBoundingClientRect()) : s.say("Choose a project first"); } const d = s.page(), line = s.ledger.current?.caretLine(); if (!d || line == null) return s.say("Put the caret on a step to plan it"); if (!core.lists(d.id, line).length) return s.say("Only a step that isn’t done can be planned"); ui.set({ planFor: { docId: d.id, line, text: d.text, at: new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0) } }); return; }
    case "newPlan": return ui.set({ newPlan: true });
    case "newProject": return s.newPage("project");
    case "palette": return ui.set({ palette: !u.palette, sheet: null });
    case "jump":
      s.setMap(false, false); showSide(s); if (size() === "desktop") requestAnimationFrame(() => { s.side.jump.current?.focus(); s.side.jump.current?.select(); }); return;
    case "find": { const q = document.getElementById("set-find") as HTMLInputElement | null; if (!q) return s.openFind(); q.focus(); return q.select(); } // Settings has its own
    case "findAll": return s.openSearch(u.find?.q);
    case "next": case "prev": { const d = s.page(); if (!u.find || !d) return s.openFind(); const n = core.find(u.find.q, d.id).length; if (n) ui.set({ find: { ...u.find, i: (u.find.i + (id === "next" ? 1 : -1) + n) % n } }); return; }
    case "back": s.back(); return;
    case "forward": s.forward(); return;
    case "side": return u.map ? s.setMap(false) : toggleSide(s);
    case "map": return s.setMap(!u.map);
    case "ahead": return s.place().k === "ahead" && !u.map ? s.closePlace() : s.openAhead();
    case "focusMode": { s.run({ do: "focusMode" }); const on = core.state.settings.focusMode; if (on && run && run.phase !== "done") s.goToRun(false); return; }
    case "hideDone": s.run({ do: "hideDone" }); return;
    case "settings": return s.place().k === "settings" && !u.map ? s.closePlace() : s.openSettings();
    case "keys": return ui.set({ keys: !u.keys });
  }
}
export function toggleSide(s: Shell) {
  if (document.documentElement.dataset.size === "desktop") s.set({ sideHidden: !s.core.state.settings.sideHidden });
  else s.ui.set({ sheet: s.ui.get().sheet === "pages" ? null : "pages" });
}

/** The sidebar, if it isn't there: what's about to happen is in it. */
export function showSide(s: Shell) { if (s.ui.get().map) return; if (size() !== "desktop") s.ui.set({ sheet: "pages" }); else if (s.core.state.settings.sideHidden) toggleSide(s); }

export function useKeys() {
  const s = useShell();
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const u = s.ui.get(), open = u.palette || u.keys || u.sheet || u.planFor || u.side || u.folders || u.newPlan;
      const id = keyOf(e);
      // Something is open over the page: it has its own keys, except the one that toggles it.
      if (open && !(id === "palette" || id === "keys" || id === "toggle")) return;
      if (id) { e.preventDefault(); if (!e.repeat || id === "next" || id === "prev" || id === "add5") command(s, id); return; }
      const n = pageNumber(e);
      if (n) { const id = shelf(s.core)[n - 1]; if (id) { e.preventDefault(); s.openPage(id); } return; }
      const t = e.target as HTMLElement, typing = t.matches("input, textarea, select, [contenteditable=true], [contenteditable=true] *");
      if (e.key === "Escape") {
        const p = s.place();
        if (u.map && !typing) { e.preventDefault(); s.setMap(false); }
        else if (u.find) { e.preventDefault(); s.closeFind(!typing || t.closest("[data-find]") != null); }
        else if (typing) t.blur();
        else if (p.k === "settings" || p.k === "tag" || p.k === "search" || p.k === "ahead") { e.preventDefault(); s.closePlace(); }
        else if (p.k === "page" && p.tag) s.openPage(p.id, { at: p.at ?? null, keep: true });
        else if (s.core.state.settings.focusMode && s.core.run()) command(s, "focusMode");
        else if (p.k === "page" && p.at) { const d = s.core.doc(p.id)!, c = s.core.zoomTitle(d)?.crumbs; s.openPage(p.id, { at: c?.at(-1)?.key ?? null }); }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || t.closest("button, a, [role=menu], [role=radiogroup]")) return;
      if (e.key === " " && s.core.run()) { e.preventDefault(); s.run({ do: "toggle" }); }
      else if (e.key.toLowerCase() === "f" && s.core.run()) command(s, "focusMode");
      else if ((e.key === "Enter" || e.key.toLowerCase() === "e") && s.place().k === "page" && !u.map) { e.preventDefault(); s.ledger.current?.focus("end"); }
    };
    // Safari writes where the selection is, even when the focus has left it: with the shortcuts or a sheet open, letters
    // still went into the page. So the selection goes with the focus. The editor keeps its own, and puts it back.
    const left = (e: FocusEvent) => {
      const el = e.target as HTMLElement; if (!el.isContentEditable) return;
      queueMicrotask(() => { const g = getSelection(); if (document.hasFocus() && !el.contains(document.activeElement) && g?.anchorNode && el.contains(g.anchorNode)) g.removeAllRanges(); });
    };
    addEventListener("keydown", down); addEventListener("focusout", left);
    return () => { removeEventListener("keydown", down); removeEventListener("focusout", left); };
  }, [s]);
}
