// The sidebar: folders first, then pages, at every level. `S.folders` and `S.docs` hold the order. The same rules as
// "The sidebar: folders and pages" in web/app.js; test/side.test.ts holds the two together.
import type { AppState, Doc, PlanList, SideFacts, SideNode } from "./types";
import type { Base } from "./ctx";
import type { Clock } from "./clock";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import { tidyFolders } from "./folders";
import { stemFor } from "./markdown";
import { norm } from "./links";
import { blankDoc } from "./state";

const F = "f/"; // a folder's row id is this and its path; a page's is the page's id
export const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);
const rebase = (p: string, from: string, to: string) => (under(p, from) ? to + p.slice(from.length) : p);
const within = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parentsOf = (dir: string) => dir.split("/").filter(Boolean).map((_, i, a) => a.slice(0, i + 1).join("/"));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

interface Snap { ids: string[]; docs: Doc[]; dirs: Map<string, string>; folders: string[]; current: string; run: AppState["run"]; lists: AppState["settings"]["planFor"] }
type After = string | null | undefined; // the row it lands under; null: first; left out: last

export function makeSide(c: Base & Parse & Rollup & Plan & Pages & Clock & { docById(id: string): Doc | undefined }) {
  const { docById } = c;
  /** `back` is for what has its own way back (planning from the map): null when it went, or why it didn't. */
  const undos: ({ before: Snap; after: Snap; moved: [string, string][] } | { back(): string | null })[] = [];
  const folders = () => c.S.folders ?? [];
  const folderAt = (path: string) => folders().find((x) => x.toLowerCase() === path.toLowerCase());
  const foldersIn = (dir: string) => folders().filter((p) => dirOf(p) === dir);
  const pagesIn = (dir: string) => c.S.docs.filter((d) => (d.dir || "") === dir);
  function node(id: string): SideNode | null {
    if (id.startsWith(F)) { const path = folderAt(id.slice(2)); return path ? { id: F + path, path, dir: dirOf(path), name: leafOf(path) } : null; }
    const doc = docById(id); return doc ? { id, doc, dir: doc.dir || "", name: c.docName(doc) } : null;
  }
  const childrenOf = (dir: string): SideNode[] => [...foldersIn(dir).map((p) => node(F + p)!), ...pagesIn(dir).map((d) => node(d.id)!)];

  // ─── What this device alone keeps: which folders are folded (never synced) ───
  const sideOf = () => (c.S.side && typeof c.S.side === "object" ? c.S.side : {}) as { shut?: string[] };
  const isShut = (path: string) => !!sideOf().shut?.includes(path);
  function setShut(paths: string[], on: boolean) { const s = new Set(sideOf().shut ?? []); paths.forEach((p) => (on ? s.add(p) : s.delete(p))); c.S.side = { ...sideOf(), shut: [...s].filter(folderAt) }; }
  function revealDir(dir: string) { const ps = parentsOf(dir).filter(isShut); if (ps.length) setShut(ps, false); return ps.length > 0; }

  // ─── Kept with the settings, so your other devices agree ───
  const kept = (plans: boolean): string[] => (Array.isArray(c.S.settings.pins) ? (c.S.settings.pins as string[]).filter((id) => { const d = docById(id); return !!d && (d.kind === "plan") === plans; }) : []);
  /** The projects you pinned. A plan has a place of its own, but one pinned before stays in the settings. */
  const pins = () => kept(false);
  const setPins = (ids: string[]) => { c.S.settings.pins = [...new Set([...kept(true), ...ids])]; };

  // ─── Plans: the lists from Settings at the top, in their order. One that's finished with (nothing open, untouched for a
  // week) or on no list is among the others. The first list and Someday never are. The same as planShelf in web/app.js. ───
  const { isSomeday, rests } = c;
  function plans(): { top: Doc[]; rest: Doc[] } {
    const top = new Set<Doc>(); c.planLists().forEach((x, i) => { const d = c.listDoc(x); if (d && (!i || !rests(d))) top.add(d); });
    return { top: [...top], rest: c.S.docs.filter((d) => d.kind === "plan" && !top.has(d)) };
  }
  /** Back on the lists at its old place, after a delete is undone. Whatever else has changed there since stays. */
  function relist(d: Doc, was: PlanList[]) {
    const i = was.findIndex((x) => (x.id ? x.id === d.id : norm(x.name) === norm(c.docName(d)))), l = c.planLists();
    if (i >= 0 && !l.some((y) => c.listDoc(y) === d)) c.S.settings.planFor = [...l.slice(0, i), was[i]!, ...l.slice(i)].map((y) => ({ ...y }));
  }
  /** On the lists, as it is: Today or Someday before it had a page is filled in, anything else goes in at `at`, or the end. */
  function listPlan(id: string, at = Infinity, kept?: number): boolean {
    const d = docById(id); if (d?.kind !== "plan") return false;
    const l = c.planLists().map((x) => ({ ...x })), i = l.findIndex((x) => c.listDoc(x) === d), it: PlanList = { name: c.docName(d), id, ...(kept ? { kept } : {}) };
    if (i < 0) l.splice(Math.min(at, l.length), 0, it); else l[i] = it;
    c.S.settings.planFor = l; return true;
  }
  function keepPlan(id: string, on: boolean): boolean {
    const d = docById(id); if (d?.kind !== "plan") return false;
    const rest = c.planLists().filter((x) => c.listDoc(x) !== d).map((x) => ({ ...x }));
    c.S.settings.planFor = on ? [...rest, { name: c.docName(d), id, kept: c.now() }] : rest; return true;
  }
  const asides = (): string[] => (Array.isArray(c.S.settings.aside) ? (c.S.settings.aside as string[]).filter((p) => typeof p === "string" && folderAt(p)) : []);
  const isAside = (dir: string, inside = "") => asides().some((p) => under(dir, p) && (!inside || !under(inside, p)));
  function setAside(path: string, on: boolean) { const a = asides().filter((p) => p !== path); c.S.settings.aside = on ? [...a, path] : a; }

  // ─── Changing it ───
  function tidyPlaces() {
    if (!c.S.folders && !c.S.docs.some((d) => d.dir)) return;
    const f = tidyFolders({ list: folders(), at: Object.fromEntries(c.S.docs.filter((d) => d.dir).map((d) => [d.id, d.dir])) });
    c.S.folders = f.list; c.S.docs.forEach((d) => { d.dir = f.at[d.id] || ""; });
  }
  const folderName = (s: string) => (s.trim() ? stemFor({ name: s, kind: "project" }) : "");
  const freeFolder = (path: string) => { let n = 1, p = path; while (folderAt(p)) p = `${path} ${++n}`; return p; };
  function addFolder(name: string, parent = ""): string {
    const path = freeFolder(within(parent, folderName(name) || "New folder"));
    c.S.folders = [...folders(), path]; tidyPlaces(); return path;
  }
  /** "Clients / Northwind": the folders on the way, made where they're missing. */
  const makeDirs = (parts: string[], from = "") => parts.reduce((dir, x) => folderAt(within(dir, folderName(x))) ?? addFolder(x, dir), from);
  function moveFolder(start: string, end: string): string | null {
    const from = folderAt(start); let to = tidyFolders({ list: [end] }).list.pop();
    if (!from || !to || from === to || (under(to, from) && to !== from)) return null;
    const parent = dirOf(to); if (parent) { const p = folderAt(parent); if (!p) return null; to = p + to.slice(parent.length); }
    if (to.toLowerCase() !== from.toLowerCase()) to = freeFolder(to);
    const at = to, move = (x: string) => rebase(x, from, at);
    if (sideOf().shut) c.S.side = { ...sideOf(), shut: sideOf().shut!.map(move) };
    if (Array.isArray(c.S.settings.aside)) c.S.settings.aside = (c.S.settings.aside as string[]).map(move);
    c.S.folders = folders().map(move); c.S.docs.forEach((d) => { d.dir = move(d.dir || ""); });
    tidyPlaces(); return to;
  }
  function settleDocs() {
    if (!c.S.docs.length) c.S.docs.push(blankDoc(c, "plan", "Today", ""));
    if (!docById(c.S.current)) c.S.current = c.S.docs[0]!.id;
    if (c.S.run && !docById(c.S.run.docId)) c.S.run = null;
    tidyPlaces();
  }
  const snap = (): Snap => ({ ids: c.S.docs.map((d) => d.id), docs: c.S.docs.slice(), dirs: new Map(c.S.docs.map((d) => [d.id, d.dir || ""])), folders: folders().slice(), current: c.S.current, run: c.S.run, lists: c.planLists() });
  const keepUndo = (u: (typeof undos)[number]) => { undos.push(u); if (undos.length > 40) undos.shift(); };
  const undoable = (back: () => string | null) => keepUndo({ back });
  /** `fn` returns the folder moves it made, or false when nothing happened. */
  function op(fn: () => [string, string][] | false | void): boolean {
    const before = snap(), moved = fn(); if (moved === false) return false;
    keepUndo({ before, after: snap(), moved: moved || [] });
    return true;
  }
  /** Puts back only what that step changed: what came since, here or from another device, stays. A string says why it couldn't. */
  function undo(): boolean | string {
    const u = undos.pop(); if (!u) return false; if ("back" in u) return u.back() ?? true; const { before: b, after: a } = u;
    u.moved.slice().reverse().forEach(([from, to]) => { if (folderAt(to)) moveFolder(to, from); });
    const kept = new Set(a.ids), back = b.docs.filter((d) => !kept.has(d.id) && !docById(d.id));
    back.forEach((d) => { d.file = null; c.S.docs.push(d); });
    c.S.docs.forEach((d) => { if (b.dirs.has(d.id) && b.dirs.get(d.id) !== a.dirs.get(d.id)) d.dir = b.dirs.get(d.id)!; });
    const at = new Map(b.ids.map((id, i) => [id, i])), place = (d: Doc) => at.get(d.id) ?? 1e9;
    c.S.docs = c.S.docs.map((d, i) => [d, i] as const).sort((x, y) => place(x[0]) - place(y[0]) || x[1] - y[1]).map((x) => x[0]);
    const was = new Set(a.folders);
    if (c.S.folders || b.folders.length) c.S.folders = [...new Set([...b.folders, ...folders().filter((x) => !was.has(x))])];
    b.lists.forEach((x) => { const d = back.find((p) => p.kind === "plan" && (x.id ? x.id === p.id : norm(x.name) === norm(c.docName(p)))); if (d) relist(d, b.lists); });
    if (back.some((d) => d.id === b.current)) c.S.current = b.current;
    if (!c.S.run && b.run && back.some((d) => d.id === b.run!.docId)) c.S.run = b.run;
    settleDocs(); return true;
  }
  const nodesOf = (ids: string[]) => ids.map(node).filter((n): n is SideNode => !!n);
  /** Without what's already inside a chosen folder. */
  const outer = (ns: SideNode[]) => ns.filter((n) => !ns.some((f) => f !== n && f.path && under(n.path ?? n.dir, f.path)));
  function orderFolders(dir: string, order: string[]) { const out: string[] = []; (function go(p: string) { (p === dir ? order : foldersIn(p)).forEach((x) => { out.push(x); go(x); }); })(""); c.S.folders = out; }
  // Folders stay above pages.
  function put(all: SideNode[], dir: string, after: After): { moved: [string, string][]; ids: string[] } | null {
    const nodes = all.filter((n) => !(n.path && under(dir, n.path))); if (!nodes.length || (dir && !folderAt(dir))) return null;
    const by = after ? node(after) : null, moved: [string, string][] = [];
    const went = nodes.filter((n) => n.path).map((n) => {
      if (n.dir === dir) return n.path!;
      const to = moveFolder(n.path!, within(dir, leafOf(n.path!))); if (to) moved.push([n.path!, to]); return to;
    }).filter((x): x is string => !!x), pages = nodes.filter((n) => n.doc).map((n) => docById(n.doc!.id)).filter((d): d is Doc => !!d);
    if (went.length) {
      const rest = foldersIn(dir).filter((p) => !went.includes(p)), i = after === null ? 0 : by?.path && rest.includes(by.path) ? rest.indexOf(by.path) + 1 : rest.length;
      orderFolders(dir, [...rest.slice(0, i), ...went, ...rest.slice(i)]);
    }
    if (pages.length) {
      const rest = c.S.docs.filter((d) => !pages.includes(d)), first = rest.findIndex((d) => (d.dir || "") === dir);
      const i = after === undefined ? rest.length : by?.doc ? rest.findIndex((d) => d.id === by.doc!.id) + 1 : first < 0 ? rest.length : first;
      pages.forEach((d) => { d.dir = dir; }); c.S.docs = [...rest.slice(0, i), ...pages, ...rest.slice(i)];
    }
    tidyPlaces(); revealDir(dir); return { moved, ids: [...went.map((p) => F + p), ...pages.map((d) => d.id)] };
  }
  const nameOf = (ns: SideNode[]) => (ns.length === 1 ? ns[0]!.name : plural(ns.length, "item"));
  /** The rows that moved (a folder's id is its path, so it changes), and what to say. */
  function place(ids: string[], dir: string, after: After): { ids: string[]; note: string } | null {
    const ns = outer(nodesOf(ids)); let went: string[] = [];
    if (!ns.length || !op(() => { const r = put(ns, dir, after); if (!r) return false; went = r.ids; return r.moved; })) return null;
    return { ids: went, note: `Moved ${nameOf(ns)} to ${dir ? leafOf(dir) : "the top level"}` };
  }
  function renameFolder(path: string, name: string): string | null {
    let to: string | null = null; const safe = folderName(name);
    if (!safe || !op(() => { to = moveFolder(path, within(dirOf(path), safe)); return to ? [[path, to]] : false; })) return null;
    return to;
  }
  /** A plan you made leaves the lists with its page. Today and Someday stay, and come back when they're next used. */
  function unlist(gone: Set<string>) {
    const lists = c.planLists(), left = lists.filter((x, i) => { const d = c.listDoc(x); return !i || !d || !gone.has(d.id) || isSomeday(d); }); if (left.length < lists.length) c.S.settings.planFor = left.map((x) => ({ ...x }));
  }
  /** `next`: the page to go to if the one you're on goes too. */
  function remove(ids: string[], next?: string): string | null {
    const ns = outer(nodesOf(ids)); if (!ns.length) return null;
    const gone = new Set(c.S.docs.filter((d) => ns.some((n) => (n.doc ? n.doc.id === d.id : under(d.dir || "", n.path!)))).map((d) => d.id));
    op(() => {
      if (c.S.run && gone.has(c.S.run.docId)) c.S.run = null;
      unlist(gone);
      c.S.docs = c.S.docs.filter((d) => !gone.has(d.id)); if (c.S.folders) c.S.folders = folders().filter((p) => !ns.some((n) => n.path && under(p, n.path)));
      if (gone.has(c.S.current) && next && docById(next)) c.S.current = next;
      settleDocs();
    });
    return `Deleted ${nameOf(ns)}${ns.length === 1 && ns[0]!.path && gone.size ? ` and its ${plural(gone.size, "page")}` : ""}`;
  }

  // ─── The number at the end of a row ───
  /** One pass for a whole drawing: every page's sums are worked out once. */
  function facts(): (n: SideNode) => SideFacts {
    const memo = new Map<string, { mins?: number; left: number; size: number; done: number }>(), pomos = (m: number) => Math.ceil(m / c.S.settings.pomo - 1e-6);
    const stat = (d: Doc) => { let s = memo.get(d.id); if (!s) { const p = d.kind === "project" ? c.projectStats(d) : null; s = p ? { left: p.fleft || 0, size: p.f || 0, done: p.fc || 0 } : { mins: c.planSnapshot(d, null).reduce((a, x) => a + x.mins, 0), left: 0, size: 0, done: 0 }; memo.set(d.id, s); } return s; };
    return (n) => {
      const r = c.S.run, live = r && r.phase !== "done" ? docById(r.docId) : undefined, isLive = !!live && (n.doc ? n.doc.id === live.id : under(live.dir || "", n.path!));
      const aside = isAside(n.path ?? n.dir);
      if (n.doc?.kind === "plan") { const m = stat(n.doc).mins!; return { mins: m, left: 0, projects: 0, done: false, frac: 0, live: isLive, aside }; }
      const ds = n.doc ? [n.doc] : c.S.docs.filter((d) => d.kind === "project" && under(d.dir || "", n.path!) && !isAside(d.dir || "", n.path!));
      const t = ds.reduce((a, d) => { const s = stat(d); a.left += s.left; a.size += s.size; a.done += s.done; return a; }, { left: 0, size: 0, done: 0 }), left = pomos(t.left);
      return { mins: 0, left, projects: n.path ? ds.length : 0, done: !!t.size && !left, frac: t.size ? t.done / t.size : 0, live: isLive, aside };
    };
  }
  return { node, childrenOf, isShut, setShut, revealDir, pins, setPins, plans, keepPlan, unlist, relist, listPlan, asides, isAside, setAside, addFolder, makeDirs, place, renameFolder, removeItems: remove, sideUndo: undo, undoable, facts, folderAt };
}
export type Side = ReturnType<typeof makeSide>;
