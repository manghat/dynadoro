// Native macOS WKWebView platform adapter (Phase 2.2).
// Faithfully ports web/app.js's Pages-on-disk, Folders-on-disk, unsynced protection,
// backup persistence, and sync state hand-over across file:// and dynadoro-app:// origins.
import {
  createCore,
  dirOf,
  fitsStem,
  fromMarkdown,
  leafOf,
  migrate,
  samePage,
  stemFor,
  tidyFolders,
  toMarkdown,
  type AppState,
  type Core,
  type Doc,
} from "@dynadoro/core";
import { createKeeper } from "@/state/keeper";
import { live, type Live, type LiveValue } from "@/state/live";
import { memoryStore, type Store } from "@/state/store";
import type { Tabs } from "@/state/tabs";
import type { PeerPresence, Platform, PlatformStatus, SettingsSection, ShellHost } from "@/shell/ports";
const EMPTY_PEERS: PeerPresence[] = [];
import type { Inside } from "./index";
import { copyText, packPage, SHARE_AT, unpackPage } from "./links";
import { createMentions } from "./mentions";
import { watchView } from "./view-watch";
import { tried, watchTried } from "@/state/tried";
import { importFiles } from "./files";
import { lateSync, syncCode, used as usesSync } from "./sync-late";
import { soon } from "./ui/soon";

export interface MacDiskFile {
  file: string;
  md?: string;
  pending?: boolean;
}

export interface MacDiskInfo {
  ok: boolean;
  error: string;
  folder: string;
  display: string;
  files?: MacDiskFile[];
  names?: string[];
  dirs?: string[];
  shown?: string[];
  wrote?: Array<{ id: string; file: string }>;
  failed?: string[];
  changed?: Array<{ file: string; md: string }>;
  removed?: string[];
  migrated?: boolean;
  switched?: boolean;
  full?: boolean;
}

export interface MacUpdateInfo {
  status: "idle" | "checking" | "current" | "available" | "downloading" | "error";
  current: string;
  latest: string;
  error: string;
  page: string;
}

export interface MacCommandHost extends ShellHost {
  macCommand?(name: string): void;
  focusLine?(line: number): void;
}

export interface MacInside {
  disk: Live<MacDiskInfo>;
  update: Live<MacUpdateInfo | null>;
  pip: Live<boolean>;
  pop: boolean;
  chooseFolder(): void;
  reveal(file?: string): void;
  checkUpdate(): void;
  installUpdate(): void;
  openURL(url: string): void;
  openApp(focus?: boolean): void;
  openSettings(): void;
  closePop(): void;
  quit(): void;
  reportSize(h: number): void;
}

interface NativeBridge {
  postMessage(msg: Record<string, unknown>): void;
}

interface MacWindow extends Window {
  webkit?: { messageHandlers?: { tempo?: NativeBridge } };
  __TEMPO_STATE__?: unknown;
  __TEMPO_DISK__?: MacDiskInfo;
  __TEMPO_SYNC__?: string;
  Tempo?: {
    flush(): string | null;
    command(name: string): void;
    external(state: unknown): void;
    disk(msg: MacDiskInfo): void;
    openShared(code: string): void;
    importFiles(files: Array<{ name: string; text: string }>): void;
    pip(on: boolean): void;
    presence(idle: number): void;
    update(info: MacUpdateInfo): void;
  };
}

const SYNC_STORE_KEY = "dynadoro.sync";
const BACKUP_STORE_KEY = "dynadoro.backup-before-sync";
const HOSTED_SERVER = "https://www.dynadoro.app";
const SAVE_DEBOUNCE_MS = 150;
/** The window's sizes, the same as web/app.js ZOOMS. */
const ZOOMS = [0.75, 0.85, 1, 1.1, 1.25, 1.4, 1.6, 1.8];

export function isMacShell(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as MacWindow).webkit?.messageHandlers?.tempo);
}

export function isPopView(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(location.search).get("view") === "pop";
}

export function postNative(msg: Record<string, unknown>): void {
  const bridge = (window as MacWindow).webkit?.messageHandlers?.tempo;
  if (!bridge) return;
  try {
    bridge.postMessage(msg);
  } catch (e) {
    console.error("native bridge postMessage failed:", e);
  }
}

const sameFile = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

const under = (p: string, dir: string): boolean => p === dir || p.startsWith(`${dir}/`);
const rebase = (p: string, from: string, to: string): string => (under(p, from) ? to + p.slice(from.length) : p);
const uid = () => Math.random().toString(36).slice(2, 10);

function fileId(text: string, file: string): string {
  const s = `${file.normalize("NFC").toLowerCase()}\n${text}`;
  const hash = (seed: number) => {
    let a = 0xdeadbeef ^ seed;
    let b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  return `f${hash(1)}${hash(2)}`;
}

function hasAccount(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { account?: unknown } | null;
    return Boolean(parsed?.account && typeof parsed.account === "object");
  } catch (e) {
    console.error("Failed to parse sync state:", e);
    return false;
  }
}

const parsed = (s: string) => { try { return (JSON.parse(s) ?? {}) as { account?: { id: string }; version?: number; archive?: Record<string, unknown> }; } catch { return {}; } };
/** Each editor keeps the sync state in its own origin's storage, and the app keeps the last one written in sync.json.
 *  After a while in the other editor this one's own is old: merging from that would bring back what was settled since. */
export function newestSync(mine: string | null, app: string | null): string | null {
  if (!mine || !app) return mine || app || null;
  if (!hasAccount(mine)) return hasAccount(app) ? app : mine;
  const a = JSON.parse(mine) as { account: { id: string }; version?: number }, b = parsed(app);
  if (!b.account) return b.archive?.[a.account.id] ? app : mine; // signed out of it in the other editor, or never in
  return a.account.id === b.account.id && (a.version ?? 0) > (b.version ?? 0) ? mine : app;
}

function pageFields(p: ReturnType<typeof fromMarkdown>): Partial<Doc> {
  return {
    kind: p.kind,
    name: p.name,
    text: p.text,
    progress: p.progress,
    took: p.took || {},
    folded: p.folded,
    zoom: p.zoom,
    meta: p.meta,
    ...(p.created != null ? { created: p.created } : {}),
  };
}

function blankDoc(kind: Doc["kind"]): Doc {
  return {
    id: uid(),
    kind,
    name: "",
    text: "",
    progress: {},
    took: {},
    folded: {},
    zoom: null,
    created: Date.now(),
    dir: "",
    file: null,
    meta: [],
  };
}

export async function createMacPlatform(): Promise<Platform & { inside: Inside; mac: MacInside; stop(): void }> {
  const win = window as MacWindow;
  const pop = isPopView();
  const primary = !pop;
  const wasFresh = !win.__TEMPO_STATE__;

  let shell: MacCommandHost | null = null;
  let waiting: ((s: MacCommandHost) => void)[] = [];
  const tell = (fn: (s: MacCommandHost) => void) => {
    if (shell) fn(shell);
    else waiting.push(fn);
  };
  const say: ShellHost["say"] = (...a) => tell((s) => s.say(...a));

  const diskLive = live<MacDiskInfo>(
    win.__TEMPO_DISK__ ?? { ok: true, error: "", folder: "", display: "" },
  );
  const updateLive = live<MacUpdateInfo | null>(null);
  const pipLive = live<boolean>(false);

  // ─── Startup hydration from injected state ───
  const initialState = migrate(win.__TEMPO_STATE__ ?? null);
  // Put in folders by the account, before this app knew of any: their files move there on the next save (web/app.js PLACED).
  const placed = new Set<string>(win.__TEMPO_STATE__ && !Array.isArray((win.__TEMPO_STATE__ as { folders?: unknown }).folders) ? initialState.docs.filter((d) => d.dir).map((d) => d.id) : []);
  let lastActive = Date.now();

  const core: Core = createCore(initialState, {
    now: Date.now,
    lastActive: () => lastActive,
    cue: (cue, manual) => {
      if (manual) postNative({ type: "cue", cue: cue === "held" ? "warn" : cue });
      tell((s) => s.cue(cue));
    },
    celebrate: (what) => tell((s) => s.celebrate(what)),
  });

  // ─── Pages & Folders on disk (faithful port of web/app.js:1817-2128) ───
  const written = new Map<string, string>(); // docId -> file + "\n" + toMarkdown(d, file)
  const typedAt = new Map<string, number>(); // docId -> last local edit timestamp
  let removedFiles: Array<{ id: string; file: string }> = [];
  let diskNames: string[] | null = Array.isArray(win.__TEMPO_DISK__?.names) ? win.__TEMPO_DISK__!.names! : null;
  let diskDirs = new Set<string>(win.__TEMPO_DISK__?.dirs ?? []);
  let shownDirs: string[] = (win.__TEMPO_DISK__?.shown ?? []).slice();
  let dirRenames: Array<{ from: string; to: string }> = [];
  let dirMoves: Array<[string, string]> = [];
  // Track previous doc file + text + folder list to detect deletions, local typing, and folder renames.
  let prevDocsMeta = new Map<string, { file: string | null; text: string; dir: string }>();
  let prevFolders: string[] = (core.state.folders ?? []).slice();
  let suppressTrash = 0;

  const onDiskNow = () => Boolean(core.state.onDisk);
  const fileText = (d: Doc, file: string) => `${file}\n${toMarkdown(d, file)}`;

  const syncTrackingSnapshots = () => {
    prevDocsMeta = new Map(core.state.docs.map((d) => [d.id, { file: d.file, text: d.text, dir: d.dir || "" }]));
    prevFolders = (core.state.folders ?? []).slice();
  };

  function planFiles(docs: Doc[] = core.state.docs): Map<string, string> {
    const plan = new Map<string, string>();
    const taken = new Set<string>();
    for (const d of docs) {
      if (d.file && dirOf(d.file) === (d.dir || "") && fitsStem(d.file, stemFor(d)) && !taken.has(d.file.toLowerCase())) {
        plan.set(d.id, d.file);
        taken.add(d.file.toLowerCase());
      }
    }
    for (const d of docs) {
      if (plan.has(d.id)) continue;
      const base = (d.dir ? `${d.dir}/` : "") + stemFor(d);
      let n = 1;
      let f: string;
      do {
        f = `${base}${n > 1 ? ` ${n}` : ""}.md`;
        n++;
      } while (taken.has(f.toLowerCase()));
      plan.set(d.id, f);
      taken.add(f.toLowerCase());
    }
    return plan;
  }

  /** Marks ONLY the given docs as matching their on-disk files. Never touches other dirty pages. */
  function markWritten(docs: Doc[]): void {
    const plan = planFiles();
    for (const d of docs) {
      if (d.file && plan.get(d.id) === d.file) {
        written.set(d.id, fileText(d, d.file));
      }
    }
  }

  function forgetFile(d: { id: string; file: string | null }, trash: boolean): void {
    written.delete(d.id);
    core.state.unsynced = (core.state.unsynced || []).filter((x) => x !== d.id);
    if (trash && onDiskNow() && d.file) {
      removedFiles.push({ id: d.id, file: d.file });
    }
  }

  function leaving(x: string): boolean {
    const ds = core.state.docs.filter((d) => under(d.dir || "", x));
    if (!ds.length || !diskNames) return false;
    const here = new Set(diskNames.map((n) => n.toLowerCase()));
    const at = `${x}/`.toLowerCase();
    return ds.every((d) => Boolean(d.file && d.file.toLowerCase().startsWith(at) && !here.has(d.file.toLowerCase())));
  }

  function tidyPlaces(): void {
    const s = core.state;
    if (!s.folders && !s.docs.some((d) => d.dir)) return;
    const f = tidyFolders({
      list: s.folders || [],
      at: Object.fromEntries(s.docs.filter((d) => d.dir).map((d) => [d.id, d.dir])),
    });
    s.folders = f.list;
    for (const d of s.docs) d.dir = f.at[d.id] || "";
    if (primary) {
      s.unmade = onDiskNow() ? s.folders.filter((x) => !diskDirs.has(x) && !leaving(x)) : [];
    }
  }

  function placeFrom(d: Doc, file: string): void {
    const from = d.dir || "";
    const to = dirOf(file);
    d.dir = to;
    if (!from || !to || from === to) return;
    const a = from.split("/");
    const b = to.split("/");
    while (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1]) {
      a.pop();
      b.pop();
    }
    dirMoves.push([a.join("/"), b.join("/")]);
  }

  function applyDirs(m: { dirs?: string[]; shown?: string[] }): boolean {
    const s = core.state;
    const moves = dirMoves;
    const was = JSON.stringify(s.folders);
    dirMoves = [];
    const now = (list?: string[]) =>
      (list || []).map((x) => dirRenames.reduce((p, r) => rebase(p, r.from, r.to), x));
    const dirs = now(m.dirs);
    diskDirs = new Set(dirs);
    shownDirs = now(m.shown);
    const caps = new Map(dirs.map((x) => [x.toLowerCase(), x]));
    if (s.folders) s.folders = s.folders.map((x) => caps.get(x.toLowerCase()) || x);
    const wait = new Set(s.unmade || []);
    const used = (x: string) => s.docs.some((d) => under(d.dir || "", x));
    const have = s.folders || [];
    const list = have
      .map((x) =>
        diskDirs.has(x) || wait.has(x) || used(x)
          ? x
          : moves.map(([a, b]) => rebase(x, a, b)).find((y) => y !== x && diskDirs.has(y)) || null,
      )
      .filter((x): x is string => Boolean(x));
    const all = [...new Set([...list, ...shownDirs])];
    if (s.folders || all.length) {
      s.folders = all;
      tidyPlaces();
    }
    return JSON.stringify(s.folders) !== was;
  }

  function dirPayload(): { dirs: { renames: Array<{ from: string; to: string }>; make: string[]; drop: string[] } } | null {
    if (!primary) return null;
    const have = core.state.folders || [];
    const renames = dirRenames;
    const make = have.filter((x) => !diskDirs.has(x) && !leaving(x));
    const drop = shownDirs.filter((x) => !have.includes(x)).sort((a, b) => b.length - a.length);
    dirRenames = [];
    return renames.length || make.length || drop.length ? { dirs: { renames, make, drop } } : null;
  }

  function diskPayload(): Record<string, unknown> {
    if (!onDiskNow()) return {};
    const plan = planFiles();
    const pages: Array<Record<string, unknown>> = [];
    if (!Array.isArray(core.state.unsynced)) core.state.unsynced = [];
    for (const d of core.state.docs) {
      const file = plan.get(d.id)!;
      const now = fileText(d, file);
      const was = written.get(d.id);
      const md = now.slice(file.length + 1);
      if (was === now) continue;
      written.set(d.id, now);
      const moved = Boolean(was && d.file && was.slice(was.indexOf("\n") + 1) === md);
      pages.push({
        id: d.id,
        file,
        prev: d.file,
        md,
        ...(moved ? { moved: true } : {}),
      });
      if (!core.state.unsynced.includes(d.id)) core.state.unsynced.push(d.id);
    }
    const removed = removedFiles;
    removedFiles = [];
    const dirs = dirPayload();
    return pages.length || removed.length || dirs ? { pages, removed, ...dirs } : {};
  }

  const movedFrom = (
    p: ReturnType<typeof fromMarkdown>,
    file: string,
    here: Set<string>,
    not?: Set<string>,
  ): Doc | null =>
    core.state.docs.find(
      (d) =>
        d.file &&
        !(not && not.has(d.id)) &&
        !here.has(d.file.toLowerCase()) &&
        leafOf(d.file).toLowerCase() === leafOf(file).toLowerCase() &&
        d.text === p.text,
    ) || null;

  function newDocFrom(p: ReturnType<typeof fromMarkdown>, file: string | null): Doc {
    const taken = (id: string | null) => !id || core.state.docs.some((d) => d.id === id);
    const id = [p.id, file ? fileId(p.text, file) : null].find((x) => !taken(x)) || uid();
    return { ...blankDoc(p.kind), ...pageFields(p), id, file: file || null, dir: file ? dirOf(file) : "" };
  }

  function mergeDisk(files: MacDiskFile[]): void {
    const clean = new Set<string>();
    suppressTrash++;
    try {
      core.replace((s) => {
        if (!Array.isArray(s.unsynced)) s.unsynced = [];
        const unsynced = new Set(s.unsynced);
        const seen = new Set<string>();
        const fresh: Doc[] = [];
        const here = new Set(files.map((f) => f.file.toLowerCase()));
        const parsed = files.map((f) => ({ f, p: f.pending ? null : fromMarkdown(f.md || "", f.file) }));
        const docById = (id: string) => s.docs.find((x) => x.id === id) || null;
        const owns = ({ f, p }: { f: MacDiskFile; p: ReturnType<typeof fromMarkdown> | null }) =>
          Boolean(p && p.id && sameFile(docById(p.id)?.file, f.file));

        for (const { f, p } of [...parsed.filter(owns), ...parsed.filter((x) => !owns(x))]) {
          if (!p) {
            const d = s.docs.find((x) => sameFile(x.file, f.file));
            if (d) {
              seen.add(d.id);
              clean.add(d.id);
            }
            continue;
          }
          const d = p.id
            ? seen.has(p.id)
              ? null
              : docById(p.id)
            : s.docs.find((x) => !seen.has(x.id) && sameFile(x.file, f.file)) || movedFrom(p, f.file, here, seen);
          if (d) {
            seen.add(d.id);
            if (unsynced.has(d.id)) {
              // Written locally last, never confirmed on disk: local copy wins!
              d.file = f.file;
              continue;
            }
            Object.assign(d, pageFields(p), { file: f.file });
            if (placed.has(d.id)) continue;
            placeFrom(d, f.file);
            if (p.tempo || d.dir) clean.add(d.id);
          } else {
            const nd = newDocFrom(p, f.file);
            fresh.push(nd);
            seen.add(nd.id);
            if ((p.tempo && nd.id === p.id) || (!p.id && nd.dir)) clean.add(nd.id);
          }
        }

        const hadFiles = s.docs.some((d) => Boolean(d.file));
        const keep = (d: Doc) => seen.has(d.id) || unsynced.has(d.id) || !d.file;
        if (!fresh.length && !seen.size && hadFiles) {
          for (const d of s.docs) if (!s.unsynced.includes(d.id)) s.unsynced.push(d.id);
        } else {
          s.docs = s.docs.filter(keep);
        }
        s.docs.push(...fresh);
        placed.clear();
        tidyPlaces();
      }, "sync");
    } finally {
      suppressTrash--;
    }

    written.clear();
    markWritten(primary ? core.state.docs.filter((d) => clean.has(d.id)) : core.state.docs);
    syncTrackingSnapshots();
  }

  function applyDisk(changed?: Array<{ file: string; md: string }>, removed?: string[]): boolean {
    let touched = false;
    const present = diskNames ? new Set(diskNames.map((n) => n.toLowerCase())) : null;
    const toMarkWritten: Doc[] = [];
    const toClearWritten: string[] = [];

    suppressTrash++;
    try {
      core.replace((s) => {
        if (!Array.isArray(s.unsynced)) s.unsynced = [];
        const docById = (id: string) => s.docs.find((x) => x.id === id) || null;

        for (const f of changed || []) {
          const p = fromMarkdown(f.md, f.file);
          let d: Doc | null = p.id
            ? docById(p.id)
            : s.docs.find((x) => sameFile(x.file, f.file)) || (present ? movedFrom(p, f.file, present) : null);
          if (d && p.id && d.file && !sameFile(d.file, f.file) && (!present || present.has(d.file.toLowerCase()))) {
            d = null; // Finder duplicate copy -> separate page
          }
          touched = true;
          if (d && d.file && !sameFile(d.file, f.file)) {
            d.file = f.file;
            placeFrom(d, f.file);
          }
          // Protect active typing OR unconfirmed local writes (`unsynced`) from being overwritten by disk.
          const recentlyTyped = d ? Date.now() - (typedAt.get(d.id) || 0) < 2000 : false;
          const isUnsynced = d ? s.unsynced.includes(d.id) : false;
          if (d && (recentlyTyped || isUnsynced)) {
            if (d.text === p.text) continue;
            toClearWritten.push(d.id);
            s.docs.push({
              ...newDocFrom(p, null),
              id: uid(),
              dir: d.dir,
              name: `${d.name || "Untitled"} (edited elsewhere)`,
            });
            continue;
          }
          if (!d) {
            const nd = newDocFrom(p, f.file);
            s.docs.push(nd);
            if ((p.tempo && nd.id === p.id) || (!p.id && nd.dir)) toMarkWritten.push(nd);
            continue;
          }
          const at = d.file;
          // Only the text changed (the usual outside edit): pomodoros and folds follow renamed lines, as they do when it's
          // typed here. They then differ from what the file says, so it's written back.
          const carry = samePage({ ...d, kind: p.kind, name: p.name, text: p.text, created: p.created ?? d.created }, { ...p, id: d.id, created: p.created ?? d.created });
          if (carry) core.dispatch({ do: "text", docId: d.id, text: p.text });
          Object.assign(d, pageFields(p), carry ? { progress: d.progress, took: d.took, folded: d.folded, zoom: d.zoom } : {}, { file: f.file });
          if (at !== f.file) placeFrom(d, f.file);
          s.unsynced = s.unsynced.filter((x) => x !== d.id);
          if ((p.tempo && samePage(d, { ...p, id: d.id })) || (!p.id && d.dir)) {
            toMarkWritten.push(d);
          } else {
            toClearWritten.push(d.id);
          }
        }

        for (const file of removed || []) {
          if (present && present.has(file.toLowerCase())) continue; // case-only rename
          const i = s.docs.findIndex((d) => sameFile(d.file, file));
          if (i < 0 || s.unsynced.includes(s.docs[i]!.id)) continue;
          touched = true;
          forgetFile(s.docs[i]!, false);
          s.docs.splice(i, 1);
        }

        if (touched) tidyPlaces();
      }, "sync");
    } finally {
      suppressTrash--;
    }

    if (!touched) return false;
    // Mark ONLY the docs read from disk, leaving any unrelated dirty pages untouched in `written`!
    for (const id of toClearWritten) written.delete(id);
    if (toMarkWritten.length) markWritten(toMarkWritten);
    syncTrackingSnapshots();
    return true;
  }

  function migrateToDisk(): void {
    const plan = planFiles();
    const pages: Array<Record<string, unknown>> = [];
    for (const d of core.state.docs) {
      const file = plan.get(d.id)!;
      const md = toMarkdown(d, file);
      const back = fromMarkdown(md, file);
      if (!samePage(d, { ...back, id: back.id })) return;
      pages.push({ id: d.id, file, prev: d.file, md });
    }
    postNative({ type: "migrate", pages });
  }

  function bootDisk(): void {
    const d = win.__TEMPO_DISK__;
    if (!d || !d.ok) {
      syncTrackingSnapshots();
      return;
    }
    const files = d.files || [];
    if (Array.isArray(d.names)) diskNames = d.names;
    if (wasFresh) {
      core.state.onDisk = true;
      if (files.length) core.state.docs = [];
      else if (primary && !hasAccount(win.__TEMPO_SYNC__ ?? null)) tried.begin(); // someone new: things to try
    }
    if (core.state.onDisk) {
      if (!core.state.folders && (d.shown || []).length) core.state.folders = d.shown!.slice();
      const unmade = (core.state.unmade || []).slice();
      diskDirs = new Set(d.dirs || []);
      mergeDisk(files);
      core.state.unmade = unmade;
      applyDirs(d);
    } else if (primary) {
      syncTrackingSnapshots();
      migrateToDisk();
    } else {
      syncTrackingSnapshots();
    }
  }

  bootDisk();

  // ─── Debounced save + flush back to mac/main.swift ───
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let suppressingSave = false;

  function writeNow(): string | null {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!dirty) return null;
    dirty = false;
    const pages = diskPayload(); // marks changed pages unsynced in core.state BEFORE JSON.stringify!
    const data = JSON.stringify(core.state);
    const msg = { type: "save", data, ...pages };
    postNative(msg);
    return JSON.stringify(msg);
  }

  function scheduleSave(): void {
    if (suppressingSave) return;
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      writeNow();
    }, SAVE_DEBOUNCE_MS);
  }

  // ─── Mirror timer + settings + chrome state to mac/main.swift ───
  // Said again only when it's different: each one sets up the notifications afresh, and this runs on every keystroke.
  const told = new Map<string, string>();
  function tellNative(msg: Record<string, unknown> & { type: string }, key: unknown = msg): void {
    const k = JSON.stringify(key);
    if (told.get(msg.type) === k) return;
    told.set(msg.type, k);
    postNative(msg);
  }
  function syncNativeState(): void {
    if (!primary) return;
    const s = core.state;
    const r = s.run;
    const view = core.run();
    const clock = core.clock();
    const st = s.settings;
    const quiet = sync.quiet();
    const rawTimeline = core.timeline();
    const message = {
      type: "state",
      phase: r ? (r.held ? "ready" : r.phase) : "idle",
      title: view?.title ?? "",
      isBreak: Boolean(view?.isBreak),
      remaining: clock?.remainingMs ?? 0,
      total: r && view ? Math.max(1, (clock?.remainingMs ?? 0) / Math.max(0.0001, 1 - (clock?.frac ?? 0))) : 0,
      quiet,
      timeline: rawTimeline,
      settings: {
        sound: st.sound,
        ambience: quiet ? "off" : st.ambience,
        volume: st.volume,
        warn: st.warn,
        barStyle: st.barStyle ?? "clock",
        barTitle: Boolean(st.barTitle),
        autoUpdate: st.autoUpdate !== false,
        popStyle: st.popStyle ?? "glass",
      },
    };
    // While it runs, what's left is the timeline's to say.
    tellNative(message, r?.phase === "running" ? { ...message, remaining: 0, total: 0 } : message);
    tellNative({ type: "theme", theme: st.theme });
    tellNative({ type: "sidebar", shown: !st.sideHidden });
    tellNative({ type: "focusMode", on: Boolean(st.focusMode) });
    tellNative({ type: "hideDone", on: Boolean(st.hideDone) });
    if (typeof st.zoom === "number") tellNative({ type: "zoom", level: st.zoom });
  }

  // ─── Persistent backup store + cross-origin sync state hand-over ───
  const baseMem = memoryStore();
  const macStore: Store = {
    ...baseMem,
    async set(key, value) {
      await baseMem.set(key, value);
      if (key === "backup-before-sync") {
        const json = JSON.stringify(value);
        try {
          localStorage.setItem(BACKUP_STORE_KEY, json);
        } catch {
          /* ignore quota */
        }
        postNative({ type: "backup", tag: "before-sync", data: json });
      }
    },
  };

  const localTabs: Tabs = {
    id: primary ? "mac-main" : "mac-pop",
    leading: () => primary,
    lead: async () => {},
    stepDown() {},
    saved() {},
    close() {},
  };

  let savedSyncState: string | null = null;
  try {
    savedSyncState = localStorage.getItem(SYNC_STORE_KEY);
  } catch {
    savedSyncState = null;
  }
  const appSync = typeof win.__TEMPO_SYNC__ === "string" && win.__TEMPO_SYNC__ ? win.__TEMPO_SYNC__ : null;
  const newest = newestSync(savedSyncState, appSync);
  if (newest && newest !== savedSyncState) {
    savedSyncState = newest;
    try {
      localStorage.setItem(SYNC_STORE_KEY, savedSyncState);
    } catch {
      /* ignore quota */
    }
  } else if (savedSyncState && savedSyncState !== appSync && hasAccount(savedSyncState)) {
    // Mirror existing localStorage sync state to Application Support/Tempo/sync.json
    postNative({ type: "syncState", data: savedSyncState });
  }

  let lastHadAccount = hasAccount(savedSyncState);

  const engine = primary && usesSync(savedSyncState) ? await syncCode().catch(() => null) : null;

  const keeper = createKeeper({
    core,
    store: macStore,
    memory: false,
    stored: null,
    tab: primary ? "mac-main" : "mac-pop",
    notes: null,
    saved() {},
    lostLead() {},
  });
  keeper.sync.state = savedSyncState;
  const origChanged = keeper.changed.bind(keeper);
  keeper.changed = () => {
    const next = keeper.sync.state;
    try {
      if (next != null) localStorage.setItem(SYNC_STORE_KEY, next);
      else localStorage.removeItem(SYNC_STORE_KEY);
    } catch {
      /* ignore quota */
    }
    const nowHasAccount = hasAccount(next);
    const explicitSignOut = lastHadAccount && !nowHasAccount;
    lastHadAccount = nowHasAccount;
    if (nowHasAccount || explicitSignOut) {
      postNative({ type: "syncState", data: next, ...(explicitSignOut ? { explicit: true } : {}) });
    }
    origChanged();
  };

  let viewingDocId: string | null = null;
  let mentionsRef: ReturnType<typeof createMentions> | null = null;
  const sync = lateSync(
    {
      core,
      keeper,
      tabs: localTabs,
      store: macStore,
      origin: HOSTED_SERVER,
      isSample: () => false,
      say: (t, ms) => say(t, undefined, ms),
      onSyncedText: (docId, oldText, newText) => mentionsRef?.onSyncedText(docId, oldText, newText),
      onRosterChange: () => mentionsRef?.refresh(),
    },
    engine,
  );
  const mentions = createMentions({
    getDocs: () => core.state.docs,
    getActiveDocId: () => viewingDocId,
    isHidden: () => document.hidden,
    isShared: (docId) => !!sync.client.linked(docId),
    getRoomId: (docId) => sync.client.linked(docId)?.r ?? null,
    getPeople: (docId) => sync.client.people(docId),
    getMyPersonId: (docId) => sync.client.personId(docId),
    getMyName: () => String(core.state.settings.displayName ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40),
    notify: (title, body, opts) => {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const n = new Notification(title, { body, tag: opts.tag, silent: opts.silent });
          n.onclick = () => { focus(); n.close(); tell((s) => s.openPage(opts.docId)); };
        } catch { /* WKWebView may disallow web Notification */ }
      }
    },
  });
  mentionsRef = mentions;

  const deviceStub = {
    view: live({ notify: "on" as const, wakeLock: false, canInstall: false, installed: true, ios: false, kept: true, prefs: { awake: false, asked: {} } }),
    askNotify: async () => "on" as const,
    setAwake() {},
    install: async () => false,
    asked() {},
    notify() {},
    start: async () => {},
    stop() {},
  };
  const updatesStub = {
    ready: live(false),
    apply() {
      postNative({ type: "update", action: "install" });
    },
    start() {},
    stop() {},
  };
  const pushStub = {
    view: live({ can: "none" as const, on: false }),
    look() {},
    setOn: async () => {},
    touched() {},
    check() {},
    start() {},
    stop() {},
  };

  const stray: LiveValue<string | null> = live<string | null>(null);

  async function finishSignIn(code: string): Promise<boolean> {
    try {
      await sync.act((c) => c.redeem(code));
      stray.set(null);
      return true;
    } catch (e) {
      say(`Sign-in didn’t finish (${(e as Error).message}). Try it again from Settings.`, undefined, 12_000);
      return false;
    }
  }

  async function openSharedLink(code: string): Promise<string | undefined> {
    if (code[0] === "L") {
      let id: string;
      try {
        id = await sync.act((c) => c.join(code));
      } catch (e) {
        say((e as { status?: number }).status === 404 ? "That live link has ended." : "That live link doesn’t open.", undefined, 7000);
        return;
      }
      say("This page is shared. Changes go both ways.", undefined, 9000, id);
      return id;
    }
    let p;
    try {
      p = await unpackPage(code);
    } catch {
      say("That link doesn’t open. It may have been cut short.", undefined, 7000);
      return;
    }
    const same = core.state.docs.find((d) => d.kind === p.kind && d.name === p.name && d.text === p.text);
    const id = same?.id ?? core.dispatch({ do: "newDoc", kind: p.kind, name: p.name, text: p.text }).docId;
    say(`${p.name ? `“${p.name}”` : "The page"} is in your pages now. It’s your own copy.`, undefined, 9000);
    return id;
  }

  async function openLink(kind: "p" | "auth", code: string): Promise<{ docId?: string; settings?: SettingsSection; view?: string }> {
    if (kind === "p" && code[0] === "A") {
      await finishSignIn(code.slice(1));
      return { settings: "sync" };
    }
    if (kind === "p" && code[0] === "V") return { view: code };
    if (kind === "auth") {
      await finishSignIn(code);
      return { settings: "sync" };
    }
    const docId = await openSharedLink(code);
    return docId ? { docId } : {};
  }

  const macInside: MacInside = {
    disk: diskLive,
    update: updateLive,
    pip: pipLive,
    pop,
    chooseFolder: () => postNative({ type: "chooseFolder" }),
    reveal: (file?: string) => postNative(file ? { type: "reveal", file } : { type: "reveal" }),
    checkUpdate: () => postNative({ type: "update", action: "check" }),
    installUpdate: () => postNative({ type: "update", action: "install" }),
    openURL: (url: string) => postNative({ type: "openURL", url }),
    openApp: (focus = false) => postNative({ type: "openApp", focus }),
    openSettings: () => postNative({ type: "openSettings" }),
    closePop: () => postNative({ type: "closePop" }),
    quit: () => postNative({ type: "quit" }),
    reportSize: (h: number) => postNative({ type: "size", h }),
  };

  const inside: Inside = {
    core,
    sync,
    device: deviceStub as unknown as Inside["device"],
    updates: updatesStub as unknown as Inside["updates"],
    push: pushStub as unknown as Inside["push"],
    stray,
    say,
    finishSignIn,
    openURL: (url: string) => postNative({ type: "openURL", url }),
    async signIn() {
      const url = await sync.act((c) => c.signInUrl("app"));
      postNative({ type: "openURL", url });
    },
  };

  // ─── Subscribe to core changes: detect deleted docs, folder renames, typing timestamps, save + syncNative ───
  let changedAt = Date.now();
  const unsubCore = core.subscribe((why) => {
    if (why !== "tick") changedAt = Date.now();
    // The timer moving on is saved too, or quitting after a block ends would bring that block back.
    if (why === "tick") scheduleSave();
    if (why !== "tick") {
      if (suppressTrash === 0) {
        const nowIds = new Set(core.state.docs.map((d) => d.id));
        for (const [id, meta] of prevDocsMeta) {
          if (!nowIds.has(id)) {
            forgetFile({ id, file: meta.file }, true);
          }
        }
      }
      if (why === "local") {
        for (const d of core.state.docs) {
          const prev = prevDocsMeta.get(d.id);
          if (prev && prev.text !== d.text) typedAt.set(d.id, Date.now());
        }
      }
      // Detect atomic folder rename (e.g. core.dispatch({ do: "renameFolder", path, name }))
      const curFolders = core.state.folders ?? [];
      if (onDiskNow() && prevFolders.length === curFolders.length) {
        const gone = prevFolders.filter((f) => !curFolders.includes(f));
        const added = curFolders.filter((f) => !prevFolders.includes(f));
        if (gone.length >= 1 && added.length === gone.length) {
          // Shortest removed & added pair is the renamed root folder
          const from = [...gone].sort((a, b) => a.length - b.length)[0]!;
          const to = [...added].sort((a, b) => a.length - b.length)[0]!;
          const allMatch = gone.every((g) => added.includes(rebase(g, from, to)));
          if (allMatch && [...diskDirs].some((x) => under(x, from))) {
            dirRenames.push({ from, to });
            diskDirs = new Set([...diskDirs].map((x) => rebase(x, from, to)));
            shownDirs = shownDirs.map((x) => rebase(x, from, to));
          }
        }
      }
      syncTrackingSnapshots();
      scheduleSave();
    }
    syncNativeState();
  });

  // ─── Moving the timer on ───
  // The app says when a block ends (to the moment, covered or not) and makes the sounds. The rest is the core's to do as
  // time passes: an edit to a running plan settles before the timer follows it, and a line checked off leaves after a
  // moment. It has to be asked; with nothing running and nothing just changed there's nothing to ask. The panel never
  // ends a block: that's the main window's.
  const beat = setInterval(() => {
    const r = core.state.run;
    if (!r && Date.now() - changedAt > 5000) return;
    if (pop && (document.hidden || (r?.phase === "running" && (core.clock()?.remainingMs ?? 1) <= 0))) return;
    core.tick();
  }, 250);

  const unwatch = primary ? watchTried(core) : () => {}, unspent = sync.view.subscribe(() => { if (sync.view.get().locked) tried.never(); }); // locked: the account is from another device
  const runMark = () => (core.state.run ? JSON.stringify({ ...core.state.run, toast: null }) : "");

  // ─── Install all 10 window.Tempo callbacks expected by mac/main.swift ───
  win.Tempo = {
    flush: () => writeNow(),

    command(name: string) {
      if (name !== "tick") lastActive = Date.now();
      if (name === "tick") {
        core.tick();
        return;
      }
      if (name === "focusMode") {
        core.dispatch({ do: "set", settings: { focusMode: !core.state.settings.focusMode } });
        return;
      }
      if (name === "sidebar") {
        core.dispatch({ do: "set", settings: { sideHidden: !core.state.settings.sideHidden } });
        return;
      }
      if (name === "hideDone") {
        core.dispatch({ do: "hideDone", on: !core.state.settings.hideDone });
        return;
      }
      if (name === "zoomIn" || name === "zoomOut" || name === "zoomReset") {
        if (!primary) return;
        const cur = Number(core.state.settings.zoom) || 1;
        const at = ZOOMS.reduce((best, z, i) => (Math.abs(z - cur) < Math.abs(ZOOMS[best]! - cur) ? i : best), 0);
        const next = name === "zoomReset" ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, at + (name === "zoomIn" ? 1 : -1)))]!;
        core.dispatch({ do: "set", settings: { zoom: next } });
        return;
      }
      if (name === "reveal") {
        const cur = core.doc(core.state.current);
        postNative(cur?.file ? { type: "reveal", file: cur.file } : { type: "reveal" });
        return;
      }
      if (name === "exportPage") {
        const cur = core.doc(core.state.current);
        if (cur) {
          const nameOut = leafOf((onDiskNow() && cur.file) || planFiles().get(cur.id) || `${stemFor(cur)}.md`);
          postNative({ type: "export", name: nameOut, md: toMarkdown(cur, nameOut) });
        }
        return;
      }
      if (name === "exportAll") {
        const plan = planFiles();
        const files = core.state.docs.map((d) => {
          const nameOut = (onDiskNow() && d.file) || plan.get(d.id) || `${stemFor(d)}.md`;
          return { name: nameOut, md: toMarkdown(d, nameOut) };
        });
        postNative({ type: "exportAll", files });
        return;
      }
      if (name === "copyLink") {
        void platform.sendCopy(core.state.current);
        return;
      }
      if (name === "settings") {
        tell((s) => s.openSettings());
        return;
      }
      if (name === "show") {
        tell((s) => s.goToRun());
        return;
      }
      tell((s) => s.macCommand?.(name));
    },

    external(state: unknown) {
      // Preserve any locally dirty edits still inside the 150ms debounce so the other view can't clobber them.
      const hadUnsent = dirty, ran = runMark();
      const unsentDocs = new Map<string, { text: string; name: string; dir: string }>();
      if (hadUnsent) {
        const curPlan = planFiles();
        for (const d of core.state.docs) {
          const f = curPlan.get(d.id)!;
          if (written.get(d.id) !== fileText(d, f)) {
            unsentDocs.set(d.id, { text: d.text, name: d.name, dir: d.dir });
          }
        }
      }
      suppressingSave = true;
      suppressTrash++;
      clearTimeout(saveTimer);
      saveTimer = undefined;
      dirty = false;
      try {
        const next = migrate(state) as AppState;
        core.replace((s) => {
          Object.assign(s, next);
          for (const [id, kept] of unsentDocs) {
            const d = s.docs.find((x) => x.id === id);
            if (d) {
              d.text = kept.text;
              d.name = kept.name;
              d.dir = kept.dir;
            }
          }
        }, "sync");
        written.clear();
        // Mark only docs that were NOT locally dirty as written; dirty docs stay un-marked so save() writes them!
        markWritten(core.state.docs.filter((d) => !unsentDocs.has(d.id)));
        syncTrackingSnapshots();
      } finally {
        suppressTrash--;
        suppressingSave = false;
      }
      // Done in the other view, on this Mac: sent to your other devices like anything typed here.
      if (primary) sync.changedBeside({ run: runMark() !== ran, typed: true });
      if (unsentDocs.size > 0) scheduleSave();
      if (primary) syncNativeState();
    },

    disk(msg: MacDiskInfo) {
      if (!msg || typeof msg !== "object") return;
      if (Array.isArray(msg.names)) diskNames = msg.names;
      const prev = diskLive.get();
      diskLive.set({
        ...prev,
        ...("ok" in msg ? { ok: msg.ok, error: msg.error || "" } : {}),
        ...(msg.folder ? { folder: msg.folder, display: msg.display } : {}),
        ...(msg.dirs ? { dirs: msg.dirs } : {}),
        ...(msg.shown ? { shown: msg.shown } : {}),
      });

      let dirtyNow = false;
      if (msg.migrated === true) {
        core.state.onDisk = true;
        dirtyNow = true;
      }
      for (const w of msg.wrote || []) {
        const d = core.doc(w.id);
        if (!d) continue;
        if (d.file !== w.file) {
          d.file = w.file;
          dirtyNow = true;
        }
        if ((core.state.unsynced || []).includes(w.id)) {
          core.state.unsynced = core.state.unsynced.filter((x) => x !== w.id);
          dirtyNow = true;
        }
      }
      if (msg.switched || msg.migrated === true) {
        diskDirs = new Set(msg.dirs || []);
        core.state.unmade = [...new Set([...(core.state.unmade || []), ...(core.state.folders || [])])];
      }
      for (const id of msg.failed || []) {
        written.delete(id); // retried on next save; stays in unsynced meanwhile
      }
      if (msg.switched) {
        suppressTrash++;
        try {
          core.replace((s) => {
            s.folder = msg.folder || null;
            for (const d of s.docs) d.file = null;
            s.unsynced = [];
          }, "sync");
        } finally {
          suppressTrash--;
        }
        dirtyNow = true;
      }
      if (msg.files && (msg.switched || msg.migrated === true || msg.full)) {
        mergeDisk(msg.files);
        dirtyNow = true;
      }
      if (msg.changed || msg.removed) {
        const unmade = (core.state.unmade || []).slice();
        const didApply = applyDisk(msg.changed, msg.removed);
        if (msg.dirs && core.state.onDisk) core.state.unmade = unmade;
        if (didApply) dirtyNow = true;
      }
      if (msg.dirs && core.state.onDisk && applyDirs(msg)) {
        dirtyNow = true;
      }
      if (dirtyNow) {
        syncTrackingSnapshots();
        scheduleSave();
        if (primary && (msg.changed || msg.removed || msg.files)) sync.changedBeside({ run: false, typed: false });
      }
    },

    openShared(code: string) {
      void openLink("p", code).then((to) => {
        if (to.docId) tell((s) => s.openPage(to.docId!));
        else if (to.settings) tell((s) => s.openSettings(to.settings));
      });
    },

    importFiles(files: Array<{ name: string; text: string }>) {
      if (!Array.isArray(files) || !files.length) return;
      void importFiles(core, files.map((f) => new File([f.text], f.name || "Imported.md"))).then((ids) => {
        const last = ids.at(-1);
        if (last) tell((s) => s.openPage(last));
      });
    },

    pip(on: boolean) {
      pipLive.set(Boolean(on));
    },

    presence(idle: number) {
      lastActive = Date.now() - Math.max(0, Number(idle) || 0) * 1000;
    },

    update(info: MacUpdateInfo) {
      updateLive.set(info);
    },
  };

  // ─── Platform status ───
  const compute = (): PlatformStatus => {
    const v = sync.view.get();
    const state = !v.account
      ? v.links.length && v.error === "offline"
        ? "offline"
        : "off"
      : v.locked
        ? "locked"
        : v.error === "offline"
          ? "offline"
          : v.error
            ? "error"
            : v.busy
              ? "busy"
              : "ok";
    return {
      storage: "ok",
      online: navigator.onLine,
      sync: {
        state,
        ...(v.account ? { email: v.account.email } : {}),
        ...(v.at ? { at: v.at } : {}),
        ...(v.error ? { error: v.error } : {}),
      },
      offer: null,
      shared: v.links,
      canShare: v.available,
    };
  };
  let status = compute();
  let shown = JSON.stringify(status);
  const changed = live(0);
  const refresh = () => {
    const next = compute();
    const s = JSON.stringify(next);
    if (s !== shown) {
      status = next;
      shown = s;
      changed.set(changed.get() + 1);
    }
  };
  sync.view.subscribe(refresh);
  core.subscribe(() => { refresh(); mentions.refresh(); });

  const syncRows = soon(async () => {
    const [ui] = await Promise.all([import("./ui/sync-settings"), sync.ready()]);
    return ui.syncSettings(inside);
  });
  const deviceRows = soon(async () => (await import("./ui/mac-settings")).macDeviceSettings(core, macInside));
  const pagesRows = soon(async () => (await import("./ui/mac-settings")).macPagesSettings(macInside));

  if (primary) {
    core.tick(); // what ended while the app was closed
    sync.start();
    syncNativeState();
    // What loading changed (pages found on disk, a page that couldn't be written last time) is written. The panel never
    // does: its copy would race this one for the files.
    scheduleSave();
  }

  // The page uses the whole window, however wide. (In a browser it stays a column.)
  if (!pop) document.documentElement?.style.setProperty("--page-w", "none");
  const bootedAt = performance.now();
  const platform: Platform & { inside: Inside; mac: MacInside; stop(): void } = {
    core,
    status: () => status,
    subscribe: changed.subscribe,
    attach(host) {
      shell = host as MacCommandHost;
      const w = waiting;
      waiting = [];
      for (const f of w) f(shell);
      return () => {
        if (shell === host) shell = null;
      };
    },
    // The window shows once this first frame, in its font, is on screen, and never an empty one. A covered window gets no
    // frames, and nobody is looking.
    drawn() {
      void document.fonts.ready.then(() => {
        const ready = () => { const ms = (v: number) => Math.round(v), nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined; postNative({ type: "ready", t: { html: ms(nav?.responseEnd ?? 0), booted: ms(bootedAt), frame: ms(performance.now()) } }); };
        if (document.hidden) setTimeout(ready, 0); else requestAnimationFrame(ready);
      });
    },
    ...(primary ? { mini: { on: pipLive.get, subscribe: pipLive.subscribe, toggle: () => postNative({ type: "pip" }) } } : {}),
    preview(what) {
      if ("sound" in what) {
        if (what.sound !== "off") postNative({ type: "preview", file: `${what.sound}-focus` });
      } else {
        postNative({ type: "previewAmb", name: what.ambience });
      }
    },
    async exportPages(docId?: string) {
      const plan = planFiles();
      if (docId) {
        const d = core.doc(docId);
        if (d) {
          const nameOut = leafOf((onDiskNow() && d.file) || plan.get(d.id) || `${stemFor(d)}.md`);
          postNative({ type: "export", name: nameOut, md: toMarkdown(d, nameOut) });
        }
      } else {
        const files = core.state.docs.map((d) => {
          const nameOut = (onDiskNow() && d.file) || plan.get(d.id) || `${stemFor(d)}.md`;
          return { name: nameOut, md: toMarkdown(d, nameOut) };
        });
        postNative({ type: "exportAll", files });
      }
    },
    async importFiles(files: File[]) {
      return { docIds: await importFiles(core, files) };
    },
    async sendCopy(docId: string, line = null) {
      const d = core.doc(docId);
      if (!d) return;
      if (!d.text.trim()) return say("There’s nothing on this page to send yet.");
      let url: string;
      try {
        url = `${SHARE_AT}#p=${await packPage(core, d, line)}`;
      } catch {
        return say(line == null ? "This page is too long for a link. Export it instead." : "This is too long for a link.");
      }
      postNative({ type: "copy", text: url });
      say(line == null ? "Link copied. The whole page is in it." : "Link copied. This line and what’s under it are in it, nothing else.");
    },
    live: {
      get available() {
        return sync.view.get().available;
      },
      shared: (docId, line = null) => !!(line == null ? sync.client.linked(docId) : sync.client.lineOf(docId, line)),
      async share(docId, line = null) {
        const d = core.doc(docId);
        if (!d) return;
        if (!d.text.trim()) return say("There’s nothing on this page to share yet.");
        try {
          const link = await sync.act((c) => (line == null ? c.share(docId) : c.shareLine(docId, line)));
          postNative({ type: "copy", text: link });
          await copyText(link).catch(() => {});
          say(
            line != null
              ? "Live link copied. Anyone with it can edit this line and what’s under it."
              : "Live link copied. Anyone with it can edit this page.",
            undefined,
            9000,
            docId,
          );
        } catch (e) {
          say((e as { status?: number }).status === 413 ? "That’s too long to share." : "Couldn’t reach the sync server.", undefined, 6000);
        }
      },
      paused: (docId, line) => (line == null ? null : sync.client.pausedLine(docId, line)),
      resume: (docId, line) =>
        sync
          .act(async (c) => {
            const r = c.lineOf(docId, line);
            if (r) await c.resumeLine(r);
          })
          .then(
            () => say("Edited together again."),
            () => say("Still paused. The page just changed, or the server couldn’t be reached.", undefined, 7000),
          ),
      viewed: (docId, line) => !!sync.client.viewOf(docId, line),
      lines: (docId) => [...new Set([...sync.client.together(docId), ...sync.client.linesOf(docId)])].filter((n) => n >= 0).sort((a, b) => a - b),
      async shareView(docId, line) {
        const d = core.doc(docId);
        if (!d) return;
        if (!d.text.trim()) return say("There’s nothing on this page to share yet.");
        try {
          const link = await sync.act((c) => c.shareView(docId, line));
          postNative({ type: "copy", text: link });
          say(`View-only link copied. Anyone with it can see ${line == null ? "this page" : "this line and what’s under it"}.`, undefined, 9000, docId);
        } catch (e) {
          say((e as { status?: number }).status === 413 ? "That’s too long to share." : "Couldn’t reach the sync server.", undefined, 6000);
        }
      },
      stopView: (docId, line, link) =>
        sync
          .act(async (c) => {
            const r = link ?? c.viewOf(docId, line);
            if (r) await c.stopView(r);
          })
          .then(() => say("That view-only link has ended."), () => say("Couldn’t reach the server, so the link still works.")),
      stop: (docId, line = null, link) =>
        sync
          .act(async (c) => {
            const r = link ?? (line == null ? null : c.lineOf(docId, line));
            if (r) await c.stopLine(r);
            else if (line == null) await c.stop(docId);
          })
          .then(() => say("No longer shared."), () => say("Couldn’t reach the server, so it’s still shared.")),
    },
    look: async (code, version) => (await import("@dynadoro/sync")).Sync.look((u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(25_000) }), code, version),
    watchView,
    presence: {
      peers: (docId) => sync.presence.get()[docId] ?? EMPTY_PEERS,
      subscribe: (fn) => sync.presence.subscribe(fn),
      setLine: (docId, line, words) => sync.setHere(docId, line, words),
      setAway: (docId) => sync.setAway(docId),
    },
    mentions: {
      people: (docId) => mentions.people(docId),
      unread: () => mentions.unread(),
      subscribe: (fn) => mentions.subscribe(fn),
      clear: (docId) => mentions.clear(docId),
      setViewing(docId) { viewingDocId = docId; if (docId && !document.hidden) mentions.clear(docId); },
    },
    openLink,
    SyncSettings: syncRows.Rows,
    DeviceSettings: deviceRows.Rows,
    PagesSettings: pagesRows.Rows,
    inside,
    mac: macInside,
    stop() {
      clearTimeout(saveTimer);
      clearInterval(beat);
      unwatch();
      unspent();
      unsubCore();
      sync.stop();
    },
  };

  return platform;
}

export type MacBarStyle = string;
