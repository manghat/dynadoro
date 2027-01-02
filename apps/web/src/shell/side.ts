// The sidebar's own state and everything it can do: which rows are chosen, the jump box, renaming, moving and undoing.
// Pages and folders themselves are the core's; this only asks it. The Mac app's is "The sidebar: folders and pages" in web/app.js.
import { dirOf, type Core, type Kind, type SideNode } from "@dynadoro/core";
import { createStore } from "./store";

export interface Row { n: SideNode; d: number }
/** The menu beside a row, or the one behind a "+": where it hangs, and what it's about. */
export interface SideMenuAt { at: DOMRect; rows: string[]; newIn?: string; moving?: boolean; /** a line of the page, from its bullet */ line?: { docId: string; line: number; /** the page's words when it opened */ text?: string } }
interface SideState {
  sel: string[]; at: string | null; anchor: string | null;
  /** The folder being shown alone. */
  only: string | null;
  edit: { id: string; fresh: boolean } | null;
  q: string; jumping: boolean; hi: number;
  /** Pages you were on, latest first. */
  lately: string[];
  /** On the map: which projects, and the ones with their steps open. Until you quit. */
  show: "all" | "free" | "quiet"; steps: string[];
}
interface Needs {
  core: Core; signedIn(): boolean; write(): void; openPage(id: string, o?: { replace?: boolean; /** the map stays over it */ behind?: boolean }): void; mapOn(): boolean; closeMap(): void; onPage(): string | null;
  newPage(kind: Kind, o: { name?: string; dir?: string; make?: string[] }): void;
  say(text: string, action?: { label: string; run(): void }, ms?: number): void; hush(text: string): void;
  menu(m: SideMenuAt | null): void; askFolders(go: () => void): void;
  /** Pages deleted from here, so the page on screen doesn't say they went somewhere else. */
  gone: Set<string>;
}
const F = "f/";
export const inside = (n: SideNode, path: string) => `${n.path ?? n.dir}/`.startsWith(`${path}/`);
export const parents = (dir: string) => dir.split("/").filter(Boolean).map((_, i, a) => a.slice(0, i + 1).join("/"));
export const spaced = (dir: string) => dir.replaceAll("/", " / ");

export const isPlan = (n: SideNode) => n.doc?.kind === "plan";
/** What ⌘1 to ⌘9 go to: the plans at the top, then the pins. */
export const shelf = (core: Core) => [...core.side.plans().top.map((d) => d.id), ...core.side.pins()];
/** What's in a folder as the tree shows it: a plan has its place at the top. */
export const treeOf = (core: Core, dir: string) => core.side.children(dir).filter((n) => !isPlan(n));
export const emptySay = (core: Core, dir: string) => { const n = core.side.children(dir).length; return n ? `${n} plan${n === 1 ? "" : "s"} in here, shown at the top` : "Empty. Drag pages here"; };
/** Every row there is to see, top to bottom. `all`: what's folded and the plans as well, for finding things. */
export function treeRows(core: Core, only: string | null, all = false): Row[] {
  const out: Row[] = [];
  (function go(dir: string, d: number) { for (const n of all ? core.side.children(dir) : treeOf(core, dir)) { out.push({ n, d }); if (n.path && (all || !core.side.isShut(n.path))) go(n.path, d + 1); } })(only ?? "", 0);
  return out;
}
/** The map's rows: the same tree, or only the folders and projects being looked for, unfolded. */
export function mapRows(core: Core, only: string | null, show: SideState["show"]): Row[] {
  if (show === "all") return treeRows(core, only);
  const keep = core.side.map(only ?? "").only(show), has = (n: SideNode) => (n.path ? core.state.docs.some((d) => keep.has(d.id) && inside({ ...n, path: undefined, dir: d.dir }, n.path!)) : keep.has(n.id)), out: Row[] = [];
  (function go(dir: string, d: number) { for (const n of treeOf(core, dir)) if (has(n)) { out.push({ n, d }); if (n.path) go(n.path, d + 1); } })(only ?? "", 0);
  return out;
}
export type Side = ReturnType<typeof createSide>;
export function createSide(o: Needs) {
  const { core } = o, ui = createStore<SideState>({ sel: [], at: null, anchor: null, only: null, edit: null, q: "", jumping: false, hi: 0, lately: [], show: "all", steps: [] });
  const tree: { current: HTMLElement | null } = { current: null }, jump: { current: HTMLInputElement | null } = { current: null };
  const focus = () => { if (tree.current) tree.current.focus({ preventScroll: true }); else requestAnimationFrame(() => tree.current?.focus({ preventScroll: true })); }; // the jump list may have its place
  const node = (id: string | null | undefined) => (id ? core.side.node(id) : null), folders = () => core.state.folders ?? [];
  const rows = () => (o.mapOn() ? mapRows(core, ui.get().only, ui.get().show) : treeRows(core, ui.get().only));
  const pick = (id: string | null) => ui.set({ sel: id ? [id] : [], at: id, anchor: id });

  // Going to a page opens the folders it's in and chooses its row.
  let cur = "";
  function follow() {
    const id = core.state.current, u = ui.get(); if (id === cur) return;
    const was = cur; cur = id; const n = node(id); if (!n) return;
    const shut = parents(n.dir).filter(core.side.isShut);
    ui.set({ lately: was ? [was, ...u.lately.filter((x) => x !== was && x !== id)].slice(0, 8) : u.lately, only: u.only && !inside(n, u.only) ? null : u.only }); pick(id);
    if (shut.length) core.dispatch({ do: "shut", paths: shut, on: false });
  }
  core.subscribe(() => {
    if (core.state.current !== cur) queueMicrotask(follow);
    const { only } = ui.get(); if (only && !node(F + only)) queueMicrotask(() => ui.set({ only: null }));
  });
  queueMicrotask(follow);

  // ─── Choosing ───
  function add(id: string) {
    const { sel } = ui.get();
    if (sel.includes(id) && sel.length > 1) { const rest = sel.filter((x) => x !== id); ui.set({ sel: rest, at: rest[0]!, anchor: rest[0]! }); }
    else ui.set({ sel: [...new Set([...sel, id])], at: id, anchor: id });
  }
  function range(id: string) {
    const r = rows().map((x) => x.n.id), a = r.indexOf(ui.get().anchor ?? ""), b = r.indexOf(id); if (a < 0 || b < 0) return pick(id);
    ui.set({ sel: r.slice(Math.min(a, b), Math.max(a, b) + 1), at: id });
  }
  /** What's chosen, in the order you see it, without what's already inside a chosen folder. */
  const picked = () => { const { sel } = ui.get(), all = rows().map((r) => r.n).filter((n) => sel.includes(n.id)); return all.filter((n) => !all.some((f) => f !== n && f.path && inside(n, f.path))); };
  function fold(path: string, deep = false) { core.dispatch({ do: "shut", paths: deep ? folders().filter((p) => `${p}/`.startsWith(`${path}/`)) : [path], on: !core.side.isShut(path) }); }
  function foldAll() { const all = folders(); core.dispatch({ do: "shut", paths: all, on: !all.every(core.side.isShut) }); }
  function showOnly(path: string | null) { if (path) core.dispatch({ do: "shut", paths: [path], on: false }); ui.set({ only: path || null }); pick(null); focus(); }
  function open(id: string) { pick(id); o.openPage(id); }

  // ─── Changing it. Every move, rename and delete can be undone ───
  let last = "";
  // One Undo at a time: it takes back the latest, so an older note can't offer it too.
  const said = (note: string) => { if (last) o.hush(last); last = note; o.say(note, { label: "Undo", run: undo }, 7000); };
  function undo() {
    const was = core.state.current; if (last) o.hush(last); last = "";
    const r = core.dispatch({ do: "sideUndo" }); if (!r.ok) { if (r.note) o.say(r.note, undefined, 5000); return; }
    for (const d of core.state.docs) o.gone.delete(d.id);
    if (core.state.current !== was) o.openPage(core.state.current, { behind: true });
  }
  /** A Mac on 2.10 or older takes a page that went into a folder for a deleted one. So the first time someone signed in
   *  puts pages in folders, they're asked to update their other Macs. Once: the answer syncs. */
  const safe = (go: () => void) => (core.state.settings.foldersOk || !o.signedIn() ? go() : o.askFolders(go));
  function move(ids: string[], dir: string, after?: string | null, quiet?: boolean) {
    const go = () => { const r = core.dispatch({ do: "place", rows: ids, dir, after }); if (!r.ok || !r.rows?.length) return; ui.set({ sel: r.rows, at: r.rows[0]!, anchor: r.rows[0]! }); if (r.note && !quiet) said(r.note); };
    if (dir && ids.some((id) => node(id)?.dir !== dir)) safe(go); else go();
  }
  function remove(ids: string[]) {
    const ns = ids.map(node).filter((n): n is SideNode => !!n); if (!ns.length) return;
    const gone = new Set(core.state.docs.filter((d) => ns.some((n) => (n.doc ? n.id === d.id : `${d.dir}/`.startsWith(`${n.path}/`)))).map((d) => d.id));
    const r = rows().map((x) => x.n), i = Math.max(0, r.findIndex((n) => ids.includes(n.id))), next = [...r.slice(i), ...r.slice(0, i).reverse()].find((n) => n.doc && !gone.has(n.id))?.id, here = o.onPage();
    gone.forEach((id) => o.gone.add(id));
    const done = core.dispatch({ do: "removeRows", rows: ids, next }); if (!done.ok) return;
    pick(core.state.current); if (here && gone.has(here)) o.openPage(core.state.current, { replace: true, behind: true }); if (done.note) said(done.note);
  }
  const edit = (id: string, fresh = false) => { pick(id); ui.set({ edit: { id, fresh } }); };
  /** `name` null: never mind. A folder just made and left without a name goes again. */
  function endEdit(id: string, name: string | null) {
    const e = ui.get().edit; if (e?.id !== id) return; ui.set({ edit: null }); const n = node(id), v = name?.trim();
    if (!n) return;
    if (name == null && e.fresh && n.path && !core.side.children(n.path).length) { core.dispatch({ do: "removeRows", rows: [id] }); return pick(core.state.current); }
    if (!v || v === n.name) return;
    if (n.doc) { core.dispatch({ do: "rename", docId: id, name: v.slice(0, 60) }); return; }
    const r = core.dispatch({ do: "renameFolder", path: n.path!, name: v }); if (r.folder) pick(F + r.folder);
  }
  const newFolder = (dir: string, ids?: string[]) => safe(() => {
    endJump(); const r = core.dispatch({ do: "newFolder", dir }); if (!r.folder) return;
    if (ids?.length) core.dispatch({ do: "place", rows: ids, dir: r.folder });
    edit(F + r.folder, !ids?.length);
  });
  const homeDir = () => ui.get().only ?? core.doc(core.state.current)?.dir ?? "";
  function pin(id: string, on: boolean) { const p = core.side.pins().filter((x) => x !== id); core.dispatch({ do: "pins", docs: on ? [...p, id] : p }); }
  function pinAt(ids: string[], i: number) { const p = core.side.pins(); core.dispatch({ do: "pins", docs: [...p.slice(0, i).filter((x) => !ids.includes(x)), ...ids, ...p] }); }

  /** Past the one above or below; at the end of a folder, out of it. */
  function nudge(id: string, by: -1 | 1) {
    const n = node(id); if (!n) return; const like = (dir: string) => treeOf(core, dir).filter((x) => !x.path === !n.path), all = like(n.dir), i = all.findIndex((x) => x.id === id);
    if (all[i + by]) return move([id], n.dir, by > 0 ? all[i + 1]!.id : all[i - 2]?.id ?? null, true);
    if (n.dir) leave(id, by < 0);
  }
  /** Out of its folder, to just under it (or above). */
  function leave(id: string, above = false) {
    const n = node(id); if (!n?.dir || n.dir === ui.get().only) return; const up = dirOf(n.dir), fs = core.side.children(up).filter((x) => x.path);
    move([id], up, n.path ? (above ? fs[fs.findIndex((x) => x.path === n.dir) - 1]?.id ?? null : F + n.dir) : null, true);
  }
  /** Into the folder above it. */
  function enter(id: string) {
    const n = node(id); if (!n) return; const fs = core.side.children(n.dir).filter((x) => x.path), to = n.path ? fs[fs.findIndex((x) => x.id === id) - 1] : fs.at(-1);
    if (to) move([id], to.path!, undefined, true);
  }

  // ─── The map ───
  const showSteps = (id: string) => { const { steps } = ui.get(); ui.set({ steps: steps.includes(id) ? steps.filter((x) => x !== id) : [...steps, id] }); };
  /** Every project's steps at once, folders opened on the way; or put away. */
  function allSteps(ids: string[], on: boolean) { ui.set({ steps: on ? ids : [] }); if (on && folders().some(core.side.isShut)) core.dispatch({ do: "shut", paths: folders(), on: false }); focus(); }
  const planned = (r: { ok: boolean; note?: string }) => { if (r.note) { if (r.ok) said(r.note); else o.say(r.note); } };
  /** The next step of each that isn't planned yet, to a list. */
  const planNext = (ids: string[], list: number) => planned(core.dispatch({ do: "planNext", docs: ids, list }));
  const planStep = (docId: string, line: number, list: number) => planned(core.dispatch({ do: "planStep", docId, line, list }));

  // ─── The jump box (the rest of it is in side-keys.ts) ───
  function endJump() { ui.set({ q: "", jumping: false, hi: 0 }); jump.current?.blur(); }
  function menu(id: string, at: DOMRect) { if (!ui.get().sel.includes(id)) pick(id); const many = picked().map((n) => n.id); o.menu({ at, rows: many.length ? many : [id] }); }
  const newMenu = (at: DOMRect, dir = homeDir()) => o.menu({ at, rows: [], newIn: dir });

  return { ui, tree, jump, focus, node, rows, pick, add, range, picked, fold, foldAll, showOnly, open, undo, move, remove, edit, endEdit, newFolder, homeDir, pin, pinAt, nudge, leave, enter, endJump, menu, newMenu, showSteps, allSteps, planNext, planStep, mapOn: o.mapOn, closeMap: o.closeMap, safe, write: o.write, newPage: o.newPage };
}
