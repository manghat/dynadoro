// The shell's one controller: what buttons, keys, gestures and notifications call. It holds no pages and no timer
// (that's the core); it knows where you are, what's open around the page, and what to say.
import { createBrowserHistory } from "@tanstack/history";
import type { Command, CommandResult, Kind, LineKey } from "@dynadoro/core";
import { createContext, use, useSyncExternalStore, type ComponentType } from "react";
import { closeOnBack } from "./closing";
import { createDates } from "./dates";
import { createSide, type SideMenuAt } from "./side";
import { placeName, placeOf, pageName, searchFor, searchOf, type Place } from "./places";
import type { CaretMark, LedgerHandle, LedgerProps, Platform, SettingsSection } from "./ports";
import { mapRoom, size } from "./size";
import { createStore } from "./store";

export interface Note { id: number; text: string; action?: { label: string; run(): void }; until: number; /** the page it's about, and goes with */ page?: string }
export interface Win { id: number; kind: "step" | "branch" | "project" | "plan"; title?: string; docId: string; nth?: number }
interface Around {
  sheet: null | "pages" | "run" | "page";
  palette: boolean; keys: boolean; menu: null | "share" | "more" | "view";
  /** Typed for the palette before its code was here. */
  early: string;
  /** Find on this page: the words, and which match is the current one. */
  find: { q: string; i: number } | null;
  /** A line being planned for a list, and where its menu hangs. */
  planFor: { docId: string; line: number; at: DOMRect; /** the page's words when it opened */ text: string } | null;
  /** A menu of the sidebar. */
  side: SideMenuAt | null;
  /** Waiting to put pages in a folder until you've said your other Macs are up to date. */
  folders: (() => void) | null;
  /** Asking what a new plan is for. */
  newPlan: boolean;
  /** The map is over the place you're in (map.tsx). */
  map: boolean;
  notes: Note[]; win: Win | null;
  /** The running line isn't on screen: the chip stands in for it. */
  runSeen: boolean;
  /** The line the timer is asking about is on screen, with its answers beside it. */
  askSeen: boolean;
  mini: Window | null;
  /** Bumped when the places you can go back to change. */
  places: number;
}
interface Left { y: number; mark?: CaretMark | null; focused?: boolean }

export type Shell = ReturnType<typeof createShell>;
export function createShell(platform: Platform, Ledger: ComponentType<LedgerProps>) {
  const core = platform.core;
  // An address typed or pasted in carries no place number: it comes after where you were, like any link. Listening
  // before the history does means it only ever sees numbered places.
  let now = { key: "", index: 0 };
  addEventListener("popstate", () => { if (now.key && window.history.state == null) { const key = Math.random().toString(36).slice(2, 10); window.history.replaceState({ key, __TSR_key: key, __TSR_index: now.index + 1 }, ""); } });
  // Places are in the hash, and only there. The library's own hash history adds the address's query to the place's, so
  // arriving by `/app/?ref=x` would break every zoom and search.
  const history = createBrowserHistory({
    parseLocation: () => {
      const href = `/${location.hash.slice(1).replace(/^\/+/, "")}`, q = href.indexOf("?");
      return { href, pathname: q < 0 ? href : href.slice(0, q), search: q < 0 ? "" : href.slice(q), hash: "", state: window.history.state ?? { key: "", __TSR_key: "", __TSR_index: 0 } };
    },
    createHref: (href) => `${location.pathname}${location.search}#${href}`,
  });
  window.history.scrollRestoration = "manual"; // settle() does it, once the page is drawn
  const ui = createStore<Around>({ sheet: null, palette: false, keys: false, menu: null, early: "", find: null, planFor: null, side: null, folders: null, newPlan: false, map: false, notes: [], win: null, runSeen: true, askSeen: false, mini: null, places: 0 });
  const ledger: { current: LedgerHandle | null } = { current: null };
  let seq = 0;
  closeOnBack(ui, history);
  // Whether the page's last zoom was made here or arrived from another device.
  let zoomed: { id: string; key: LineKey | null; sync: boolean } = { id: "", key: null, sync: false };
  core.subscribe((why) => { const d = why !== "tick" && core.doc(core.state.current); if (d && (d.id !== zoomed.id || d.zoom !== zoomed.key)) zoomed = { id: d.id, key: d.zoom, sync: why === "sync" }; });
  const zoomCame = (docId: string) => zoomed.id === docId && zoomed.sync;

  // ─── Places ───
  const place = (): Place => { const l = history.location; return placeOf(l.pathname, searchOf(l.search)); };
  const names = new Map<number, Place>(), left = new Map<string, Left>();
  const stateOf = (s: unknown) => s as { key?: string; __TSR_index?: number };
  let keepScroll = false, landing: { docId: string; line: number; col?: number; glow?: boolean; caret?: boolean; ask?: boolean } | null = null;
  try { for (const [k, y] of JSON.parse(sessionStorage.getItem("shell.scroll") ?? "[]")) left.set(k, { y }); } catch { /* a fresh start is fine */ }
  addEventListener("pagehide", () => { if (!ui.get().map) left.set(now.key, { ...left.get(now.key), y: scrollY }); try { sessionStorage.setItem("shell.scroll", JSON.stringify([...left].slice(-50).map(([k, v]) => [k, v.y]))); } catch { /* full */ } });
  let due: { page: string; until: number; say(): void } | null = null; // a note whose page is still opening
  const onPage = (id: string) => { const p = place(); return p.k === "page" && p.id === id; };
  // Going anywhere puts the map away. What's under it was noted when it opened; the scroll now is the map's own.
  let behind = false; // the page under the map changes by itself (it was deleted there): that isn't going anywhere
  function leave() { letGo(); if (ui.get().map) { if (!behind) ui.set({ map: false }); return; } if (now.key) left.set(now.key, { y: scrollY, mark: ledger.current?.mark(), focused: ledger.current?.hasFocus() }); }
  function arrive() {
    const s = stateOf(history.location.state), index = s.__TSR_index ?? 0;
    if (s.key !== now.key && index > now.index) for (const i of names.keys()) if (i > index) names.delete(i);
    now = { key: s.key ?? "", index }; names.set(index, place());
    ui.set({ places: ui.get().places + 1, notes: ui.get().notes.filter((n) => !n.page || onPage(n.page)) });
    const bridge = (window as { webkit?: { messageHandlers?: { tempo?: { postMessage(m: unknown): void } } } }).webkit?.messageHandlers?.tempo;
    if (bridge) { try { bridge.postMessage({ type: "nav", back: Boolean(can(-1)), forward: Boolean(can(1)) }); } catch { /* ignore */ } }
    if (due && onPage(due.page)) { const d = due; due = null; if (Date.now() < d.until) d.say(); }
  }
  history.subscribe(leave); // before the router hears of it, so what's on screen is still the old place
  /** The editor guesses how tall the lines it hasn't drawn are, and moves the page when it finds out. Hold on until it's
   *  still (a few frames), unless you scroll or go somewhere first. */
  let holding = 0;
  const letGo = () => { cancelAnimationFrame(holding); holding = 0; };
  for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(e, letGo, { passive: true, capture: true });
  function scrollBack(y: number) {
    letGo(); scrollTo(0, y); if (!y) return;
    let still = 0, frames = 0;
    const look = () => { if (Math.abs(scrollY - y) > 1) { scrollTo(0, y); still = 0; } else still++; holding = still < 6 && ++frames < 40 ? requestAnimationFrame(look) : 0; };
    holding = requestAnimationFrame(look);
  }
  /** Called once a place is on screen: put the scroll and caret back, or land where a link asked. */
  function settle() {
    if (keepScroll) { keepScroll = false; return; }
    // The place on screen now, which the history knows before `arrive` is called.
    const was = left.get(stateOf(history.location.state).key ?? ""), p = place(), to = landing; landing = null;
    if (to && p.k === "page" && p.id === to.docId) return requestAnimationFrame(() => to.ask && ledger.current?.focusAsk?.() ? undefined : (to.caret === false ? ledger.current?.reveal(to.line, { glow: to.glow }) : ledger.current?.focusLine(to.line, { col: to.col, glow: to.glow })));
    scrollBack(was?.y ?? 0);
    // Somewhere that isn't a page: a screen reader starts at its heading.
    if (p.k !== "page" && (document.activeElement === document.body || !document.activeElement)) { const h = document.querySelector<HTMLElement>("main h1"); if (h) { h.tabIndex = -1; h.style.outline = "none"; h.focus({ preventScroll: true }); } }
    if (was?.focused && was.mark != null) requestAnimationFrame(() => { ledger.current?.restore(was.mark); scrollBack(was.y); });
  }
  const go = (path: string, o: { search?: Record<string, string | undefined>; replace?: boolean; keep?: boolean } = {}) => {
    const href = path + searchFor(o.search ?? {}), here = href === history.location.href;
    if (o.keep) keepScroll = !here; else ui.set({ menu: null });
    if (!here) history[o.replace ? "replace" : "push"](href); else if (ui.get().map && !behind) ui.set({ map: false });
  };
  function openPage(docId: string, o: { at?: LineKey | null; tag?: string; line?: number; col?: number; glow?: boolean; caret?: boolean; ask?: boolean; replace?: boolean; keep?: boolean } = {}) {
    const d = core.doc(docId); if (!d) return;
    if (!o.keep) ui.set({ sheet: null, palette: false });
    // A zoom is remembered with its page, so going to the page goes back into it unless a line outside is wanted.
    let at = o.at === undefined ? d.zoom : o.at;
    if (o.line != null && o.line >= 0) {
      const L = core.lines(d), l = L[o.line];
      if (l) {
        for (let a = l.parent; a >= 0; a = L[a]!.parent) if (d.folded[L[a]!.key]) core.dispatch({ do: "fold", docId, key: L[a]!.key, on: false });
        const root = L.find((x) => x.key === at); if (root && !(o.line >= root.line && o.line <= root.end)) at = null;
        landing = { docId, line: o.line, col: o.col, glow: o.glow, caret: o.caret, ask: o.ask };
      }
    }
    const p = place(), same = p.k === "page" && p.id === docId && (p.at ?? null) === (at ?? null) && p.tag === o.tag;
    if (same) { if (!ui.get().map) settle(); else if (!behind) ui.set({ map: false }); /* it settles as it's drawn */ return; }
    go(`/p/${encodeURIComponent(docId)}`, { search: { at: at ?? undefined, tag: o.tag }, replace: o.replace, keep: o.keep });
  }
  /** Settings, a tag, a search: closing one is a step back, so Forward opens it again. */
  function closePlace() {
    const back = names.get(now.index - 1);
    if (back && (back.k !== "page" || core.doc(back.id))) history.back(); else openPage(core.state.current, { replace: true });
  }
  /** The nearest place that way. A deleted page drops out: it's stepped over. */
  function near(dir: -1 | 1) { for (let n = dir; names.has(now.index + n); n += dir) { const name = placeName(core, names.get(now.index + n)!); if (name) return { name, n }; } return null; }
  const can = (dir: -1 | 1) => near(dir)?.name ?? null, step = (dir: -1 | 1) => { const to = near(dir); if (to) window.history.go(to.n); };

  // ─── The map ───
  /** A look at everything, not a place: Back doesn't stop at it, and the page comes back as you left it. `write` false: something else is about to have the keyboard. */
  function setMap(on: boolean, write = true) {
    if (on === ui.get().map) return;
    if (on) {
      if (size() === "phone" || !mapRoom.matches) return say("The map needs a wider window");
      side.endJump(); leave(); side.ui.set({ show: "all" }); ui.set({ map: true, find: null, menu: null, sheet: null, palette: false }); scrollTo(0, 0); return;
    }
    const l = left.get(now.key); if (l && !write) left.set(now.key, { ...l, focused: false });
    ui.set({ map: false }); if (write && !l?.focused) requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) side.tree.current?.focus({ preventScroll: true }); });
  }

  // ─── Saying things ───
  function say(text: string, action?: Note["action"], ms = action ? 8000 : 3200, page?: string, away?: string) {
    if (page && !onPage(page)) {
      if (!away) { due = { page, until: Date.now() + ms, say: () => say(text, action, ms, page) }; return; }
      text = away; page = undefined; // you left while it was being done
    }
    const id = ++seq, note = { id, text, action, until: Date.now() + ms, page };
    ui.set({ notes: [...ui.get().notes.filter((n) => n.text !== text).slice(-1), note] });
    setTimeout(() => hush(id), ms);
  }
  const hush = (id: number) => ui.set({ notes: ui.get().notes.filter((n) => n.id !== id) });

  // ─── Doing things ───
  /** Every command goes through here, so what the core has to say about it is always said. */
  function told(r: CommandResult, cmd: Command) {
    if (r.confirm) say(r.note ?? "Press again to go ahead", { label: "Go ahead", run: () => { const again = run(cmd); if (again.ok && cmd.do === "end") ui.set({ sheet: null }); } }, 3000);
    else if (r.note) say(r.note);
    return r;
  }
  const run = (cmd: Command) => told(core.dispatch(cmd), cmd);
  const page = () => { const p = place(); return core.doc(p.k === "page" ? p.id : core.state.current); };
  function start() { const d = page(); if (d) run({ do: "start", docId: d.id, line: ledger.current?.caretLine() ?? null }); }
  /** To the line the timer is asking about, with its answers under the keys. False when it isn't asking. */
  function goToAsk() { const a = core.ask(); ui.set({ sheet: null }); if (a) openPage(a.docId, { line: a.line, caret: false, glow: true, ask: true }); return !!a; }
  function goToRun(caret = true) {
    const r = core.run(); ui.set({ sheet: null }); if (!r) return;
    openPage(r.docId, r.line >= 0 ? { line: r.line, caret } : {});
  }
  /** It goes where the page you're on is, unless told. */
  function newPage(kind: Kind, name?: string, text?: string, replace?: boolean, { list, ...at }: { dir?: string; make?: string[]; /** a plan for the top of the sidebar, Ahead and "Plan for" */ list?: boolean } = { dir: page()?.dir }) {
    const r = core.dispatch({ do: "newDoc", kind, name, text, ...at });
    if (r.docId) { if (list) core.dispatch({ do: "listPlan", docId: r.docId }); openPage(r.docId, { replace }); if (!name) requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-page-name]")?.focus()); }
  }
  /** The page on screen isn't there any more. Said only when it went without you: deleted on another device, or in another tab. */
  const deleted = new Set<string>();
  function lost(docId: string, name: string | null) {
    openPage(core.state.current, { replace: true });
    if (name && !deleted.has(docId)) say(`${name} was deleted somewhere else`, undefined, 6000);
  }
  function deletePage(docId: string) {
    const d = core.doc(docId); if (!d) return;
    deleted.add(docId); const r = core.dispatch({ do: "delete", docId });
    if (!r.ok) deleted.delete(docId);
    if (!r.ok) return void told(r, { do: "delete", docId });
    openPage(core.state.current, { replace: true });
    say(`${pageName(d)} deleted`, { label: "Undo", run: () => { deleted.delete(docId); const u = core.dispatch({ do: "undelete" }); openPage(u.docId ?? docId); } }, 9000);
  }
  async function importFiles(all: File[]) {
    const text = all.filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
    if (!text.length) return void say("Only Markdown and text files can become pages");
    const r = await platform.importFiles(text); if (r.docIds[0]) openPage(r.docIds[0]);
  }
  /** The core asks before it cuts a block short; asking again within a moment goes through. */
  function end() { const r = run({ do: "end" }); if (r.ok) ui.set({ sheet: null }); return r; }
  function openFind() {
    setMap(false, false); const d = page(), p = place(); if (!d) return;
    if (p.k !== "page") return void go("/search");
    const f = ui.get().find; if (f) return void openSearch(f.q);
    ui.set({ find: { q: ledger.current?.selectedText() || (p.tag ? `#${p.tag} ` : ""), i: 0 } });
  }
  function openSearch(q = "") { ui.set({ find: null, sheet: null, palette: false }); go("/search", { search: { q } }); }
  function closeFind(land: boolean) {
    const f = ui.get().find, d = page(); if (!f) return;
    const hit = land && d && f.q.trim() ? core.find(f.q, d.id)[f.i] : undefined;
    ui.set({ find: null });
    // Unless you've already gone somewhere else in that frame.
    if (hit) requestAnimationFrame(() => { const p = place(); if (p.k === "page" && p.id === hit.docId) openPage(hit.docId, { line: hit.line, col: hit.ranges[0]?.[1], glow: true }); });
    else if (land) ledger.current?.focus();
  }

  platform.attach({
    say, goToRun: () => { if (!goToAsk()) goToRun(); }, openPage: (id) => openPage(id), openSettings: (s) => openSettings(s),
    celebrate: (w) => { ui.set({ win: { ...w, id: ++seq } }); },
    cue: () => {},
    macCommand(name: string) {
      // Through run(), so what the core has to say (or ask, before it ends a block) is said.
      if (name === "toggle" || name === "skip" || name === "done" || name === "add5") { if (core.run()) run({ do: name }); }
      else if (name === "restart") run({ do: "restartBlock" });
      else if (name === "end") { if (core.run()) end(); }
      else if (name === "newPlan") ui.set({ newPlan: true });
      else if (name === "newProject") newPage("project");
      else if (name === "newFolder") { const r = core.dispatch({ do: "newFolder", dir: page()?.dir }); if (r.folder) side.edit(`f/${r.folder}`); }
      else if (name === "ahead") { if (place().k === "ahead" && !ui.get().map) closePlace(); else openAhead(); }
      else if (name === "map") setMap(!ui.get().map);
      else if (name === "jump") ui.set({ palette: true });
      else if (name === "keys") ui.set({ keys: true });
      else if (name === "find") openFind();
      else if (name === "findAll") openSearch();
      else if (name === "findNext" || name === "findPrev") { const f = ui.get().find, d = page(); if (!f || !d) return openFind(); const n = core.find(f.q, d.id).length; if (n) ui.set({ find: { ...f, i: (f.i + (name === "findNext" ? 1 : -1) + n) % n } }); }
      else if (name === "back") step(-1);
      else if (name === "forward") step(1);
      else if (name === "start") start();
      else if (name === "startLine") { const d = page(); if (d) run({ do: "start", docId: d.id, line: ledger.current?.caretLine() ?? 0 }); }
      else if (name === "popShown") { const r = core.run(), d = page(); if (r && d && r.docId === d.id && r.line >= 0) ledger.current?.focusLine(r.line); else ledger.current?.focus("end"); }
    },
  });
  const side = createSide({
    core, mapOn: () => ui.get().map, signedIn: () => platform.status().sync.state !== "off", write: () => requestAnimationFrame(() => ledger.current?.focus("end")), onPage: () => { const p = place(); return p.k === "page" ? p.id : null; },
    openPage: (id, { behind: under, ...to } = {}) => { behind = !!under && ui.get().map; if (behind) setTimeout(() => { behind = false; }); openPage(id, to); }, closeMap: () => setMap(false),
    newPage: (kind, { name, ...at }) => newPage(kind, name, undefined, false, at), say: (text, action, ms) => say(text, action, ms), hush: (text) => ui.set({ notes: ui.get().notes.filter((n) => n.text !== text) }),
    menu: (m) => ui.set({ side: m }), askFolders: (go) => ui.set({ folders: go }), gone: deleted,
  });
  const dates = createDates({
    core, dispatch: (cmd) => told(core.dispatch(cmd), cmd), say: (text, action) => say(text, action), openPage: (id, line) => openPage(id, line == null ? { at: null } : { line, glow: true }),
    busy: () => { const u = ui.get(); return u.palette || u.keys || !!u.sheet || !!u.planFor || !!u.side || !!u.folders || u.newPlan || !!u.menu; }, focusPage: () => ledger.current?.focus("end"), again: () => ledger.current?.again?.(),
  });
  const openAhead = () => { ui.set({ sheet: null, palette: false, find: null }); go("/ahead"); };
  const openSettings = (section?: SettingsSection) => { ui.set({ sheet: null, palette: false }); go(section ? `/settings/${section}` : "/settings"); };

  return {
    platform, core, Ledger, ledger, ui, history, side, dates,
    /** What the address says is on screen (router.tsx). */
    arrive, place, settle, openPage, closePlace, can, back: () => step(-1), forward: () => step(1),
    openTag: (tag: string) => { ui.set({ sheet: null, palette: false, find: null }); go(`/tag/${encodeURIComponent(tag)}`); },
    openView: (code: string, replace?: boolean) => { ui.set({ sheet: null, palette: false, find: null }); go(`/view/${encodeURIComponent(code)}`, { replace }); },
    openSearch, openSettings, openAhead, go, setMap,
    say, hush, run, told, page, start, goToRun, goToAsk, newPage, deletePage, importFiles, lost, zoomCame, end, openFind, closeFind,
    set: (settings: Parameters<typeof core.dispatch>[0] extends infer C ? (C extends { do: "set"; settings: infer S } ? S : never) : never) => core.dispatch({ do: "set", settings }),
  };
}

export const ShellContext = createContext<Shell | null>(null);
export function useShell() { const s = use(ShellContext); if (!s) throw new Error("no shell"); return s; }
/** The core, read again whenever it changes. */
export function useCore() { const { core } = useShell(); useSyncExternalStore(core.subscribe, () => core.version); return core; }
export function useStatus() { const { platform } = useShell(); return useSyncExternalStore(platform.subscribe, platform.status); }
