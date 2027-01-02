// The sidebar's keys and its jump box. They come with the list (tree.tsx), after the page.
import { dirOf, type Core, type SideNode } from "@dynadoro/core";
import { isMac } from "./keys";
import type { Shell } from "./shell";
import { inside, parents, treeOf, treeRows, type Side } from "./side";

const F = "f/";
const wordsOf = (q: string) => q.toLowerCase().split(/[\s/]+/).filter(Boolean);
export const partsOf = (q: string) => q.split("/").map((x) => x.trim()).filter(Boolean);

/** Pages and folders by any words of their name or folders, in the tree's order, and which is the likeliest. */
export function jumpFind(core: Core, q: string): { hits: SideNode[]; best: number } {
  const w = wordsOf(q), hits: SideNode[] = []; let best = 0, top = -1; if (!w.length) return { hits, best };
  for (const { n } of treeRows(core, null, true)) {
    const own = n.name.toLowerCase(), full = `${n.dir} ${own}`.toLowerCase();
    if (!w.every((x) => full.includes(x)) || !w.some((x) => own.includes(x))) continue;
    const s = (own.startsWith(w[0]!) ? 4 : own.split(/[^\p{L}\p{N}]+/u).some((p) => p.startsWith(w[0]!)) ? 2 : 0) + w.filter((x) => own.includes(x)).length + (n.doc ? 0.5 : 0);
    if (s > top) { top = s; best = hits.length; } hits.push(n);
  }
  return { hits, best };
}

export const recent = (side: Side) => side.ui.get().lately.map(side.node).filter((n): n is SideNode => !!n).slice(0, 6);
export const type = ({ side, core }: Shell, q: string) => side.ui.set({ q, jumping: true, hi: jumpFind(core, q).best });
export function goHit(s: Shell, n: SideNode, write: boolean) {
  const { side, core } = s, { ui, pick, focus } = side; side.endJump();
  if (n.path) { const shut = parents(n.dir).filter(core.side.isShut); if (shut.length) core.dispatch({ do: "shut", paths: shut, on: false }); const { only } = ui.get(); if (only && !inside(n, only)) ui.set({ only: null }); pick(n.id); return focus(); }
  side.open(n.id); if (write) side.write(); else focus();
}
/** "Clients / Northwind / Mailer" makes the folders it needs on the way. */
export function make({ side }: Shell) {
  const parts = partsOf(side.ui.get().q), name = parts.pop(); if (!name) return;
  const go = () => { const dir = side.homeDir(); side.endJump(); side.newPage("project", parts.length ? { name, make: parts } : { name, dir }); side.write(); };
  if (parts.length) side.safe(go); else go();
}
export function jumpKey(s: Shell, e: React.KeyboardEvent) {
  const { side, core } = s, { ui } = side;
  if (e.nativeEvent.isComposing) return; const { hi } = ui.get(), q = ui.get().q.trim(), list = q ? jumpFind(core, q).hits : recent(side), end = list.length - (q ? 0 : 1);
  if (e.key === "Escape") { e.preventDefault(); side.endJump(); side.write(); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); ui.set({ hi: Math.max(0, Math.min(end, hi + (e.key === "ArrowDown" ? 1 : -1))) }); }
  else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (q && (e.shiftKey || hi >= list.length)) return make(s); const n = list[hi]; if (n) goHit(s, n, true); }
}

// ─── Keys, with the list in focus ───
export function treeKey({ side, core }: Shell, e: React.KeyboardEvent) {
  if (e.target !== e.currentTarget) return;
  const { ui, pick, range, showOnly, fold, open } = side, u = ui.get(), list = side.rows().map((r) => r.n), i = list.findIndex((n) => n.id === u.at), n = list[i], mod = isMac ? e.metaKey : e.ctrlKey, stop = () => e.preventDefault();
  const to = (k: number) => { stop(); const v = list[Math.min(list.length - 1, Math.max(0, k))]; if (v) { if (e.shiftKey && u.anchor) range(v.id); else pick(v.id); } };
  if (e.altKey && e.shiftKey && e.key.startsWith("Arrow")) { stop(); if (n) ({ ArrowUp: () => side.nudge(n.id, -1), ArrowDown: () => side.nudge(n.id, 1), ArrowLeft: () => side.leave(n.id), ArrowRight: () => side.enter(n.id) })[e.key as "ArrowUp"]?.(); return; }
  if (mod && !e.shiftKey && !e.altKey && e.code === "KeyZ") { stop(); return side.undo(); }
  if (mod && e.code === "Period") { if (e.shiftKey && u.only) { stop(); showOnly(dirOf(u.only)); } else if (!e.shiftKey && n?.path) { stop(); showOnly(n.path); } return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (side.mapOn()) {
    if (/^[1-9]$/.test(e.key)) { stop(); return side.planNext(side.picked().map((x) => x.id), +e.key - 1); }
    if (n?.doc && (e.key === "ArrowLeft" || e.key === "ArrowRight") && u.steps.includes(n.id) === (e.key === "ArrowLeft") && core.side.map().projects.get(n.id)?.steps.length) { stop(); return side.showSteps(n.id); }
  }
  switch (e.key) {
    case "ArrowDown": return to(i + 1); case "ArrowUp": return to(i < 0 ? 0 : i - 1); case "Home": return to(0); case "End": return to(list.length - 1);
    case "ArrowRight": stop(); if (n?.path) { if (core.side.isShut(n.path)) fold(n.path); else if (treeOf(core, n.path).length) to(i + 1); } return;
    case "ArrowLeft": stop(); if (n?.path && !core.side.isShut(n.path)) fold(n.path); else if (n?.dir && n.dir !== u.only) pick(F + n.dir); return;
    case "Enter": stop(); if (n?.path) fold(n.path); else if (n) { open(n.id); side.write(); } return;
    case "F2": stop(); if (n) side.edit(n.id); return;
    case "Backspace": case "Delete": stop(); return side.remove(side.picked().map((x) => x.id));
    case "ContextMenu": { stop(); const el = side.tree.current?.querySelector("[data-at]"); if (n && el) side.menu(n.id, el.getBoundingClientRect()); return; }
    case "Escape": stop(); if (u.sel.length > 1) pick(u.at); else if (u.only) showOnly(null); else if (side.mapOn()) side.closeMap(); else side.write(); return;
  }
}
