// Account sync and live links: what `syncHost` and the code around it do in web/app.js, on the core. The engine and
// the merge rules are the shipped ones (packages/sync). Off until you sign in or make a link.
import type { AppState, Core, Doc } from "@dynadoro/core";
import { createWire, createWsChannel, Merge, Sync, type SyncAccount, type SyncClient, type SyncHost, type SyncPrices, type WsChannel } from "@dynadoro/sync";
import type { Keeper } from "@/state/keeper";
import { live, type Live } from "@/state/live";
import type { PeerPresence } from "@/shell/ports";
import type { Store } from "@/state/store";
import type { Tabs } from "@/state/tabs";
import { tried } from "@/state/tried";
import { createPresence } from "./presence";

type Json = Record<string, unknown>;
/** These belong to one machine or one window, so they don't follow you (web/app.js LOCAL_SETTINGS). `pal` is a setting that's gone; saved states may still hold it. */
const LOCAL = new Set(["pal", "popStyle", "barStyle", "barTitle", "autoUpdate", "sideHidden", "zoom"]);
const LOOK_MS = 500, ASK_MS = 60_000, FOCUS_MS = 5000, TIMEOUT = 25_000;
/** How long to leave between checks: the shipped app's rules (docs/SYNC.md "How often it checks"). Edits, focus and
 *  coming back online don't wait for it. Each check costs the server something and nearly all find nothing. */
export function syncEvery(o: {
  visible: boolean; /** ms since something arrived from elsewhere */ sinceHeard: number; /** ms since a key, a click or coming back */ sinceUsed: number;
  /** The page that's open has a live link. */ linked: boolean; running: boolean; remainingMs: number; rings: boolean;
  /** Live WebSocket connected to the DO: polling becomes a slow fallback only. */ wsConnected?: boolean;
}): number {
  if (o.wsConnected) return 120_000;
  if (o.visible && o.sinceHeard < 20_000) return 2000; // someone is at it right now
  if (o.visible && (o.linked || o.sinceHeard < 60_000)) return 4000;
  if (o.running && o.remainingMs < 45_000 && o.rings) return 4000; // about to ring: a pause elsewhere has to get here first
  if ((o.visible && Math.min(o.sinceUsed, o.sinceHeard) < 300_000) || o.sinceHeard < 60_000) return 10_000;
  return o.visible || o.running ? 30_000 : 120_000;
}
/** How long until an edit is sent: at a pause in the typing, and without one every few seconds. Sooner when someone's likely watching. */
export const sendIn = (o: { together: boolean; sinceUnsent: number }): number => Math.max(0, Math.min(o.together ? 300 : 900, 4000 - o.sinceUnsent));
const copy = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export interface SyncView {
  /** The server that sent this page can sync. */
  available: boolean; /** What it charges for sync, if it does. */ prices: SyncPrices | null; account: SyncAccount | null; locked: boolean; busy: boolean;
  at: number; error: string; server: string; /** What's shared, one entry for each link. */ links: string[];
  /** A sign-in was started here and hasn't come back. */
  waiting: boolean;
}
export interface SyncParts {
  core: Core; keeper: Keeper; tabs: Tabs; store: Store;
  say(text: string, ms?: number): void;
  isSample(d: Doc): boolean;
  fetch?: typeof fetch; origin?: string;
  /** In place of the keeper's, when this came late (sync-late.ts). */
  onRun?(fn: () => void): void;
  /** Called after a sync round finishes when a remote sync updated a page's text (so room rosters are already merged). */
  onSyncedText?(docId: string, oldText: string, newText: string): void;
  /** Called when room rosters or links may have changed. */
  onRosterChange?(): void;
}
export interface SyncControl {
  readonly view: Live<SyncView>;
  readonly client: SyncClient;
  /** Another of your devices is the one you're using: it rings, this one doesn't. */
  quiet(): boolean;
  round(): Promise<void>;
  /** Run something that changes the session or a link: in the leading tab, and on disk when it resolves. */
  act<T>(fn: (c: SyncClient) => Promise<T> | T): Promise<T>;
  /** Another tab may have changed the session or links. */
  reload(): void;
  /** The server's address changed: ask it whether it can sync. */
  recheck(): void;
  /** The pages changed here, but not in this window (the Mac's menu bar panel, or a file edited in another app), so the
   *  core calls it "sync". It's this device's all the same, and is sent. `run`: a person moved the timer.
   *  `typed`: false for a file, where a shared line that was replaced isn't taken for the same line. */
  changedBeside(o: { run: boolean; typed: boolean }): void;
  /** Whether the active edge server supports WebSockets and all active channels are open. */
  wsConnected?(): boolean;
  /** Active remote collaborators per docId (Step 3 presence). */
  readonly presence: Live<Record<string, PeerPresence[]>>;
  setHere(docId: string, line: number, words: string): void;
  setAway(docId: string): void;
  start(): void; stop(): void;
}

const syncPage = (d: Doc): Json => copy({ kind: d.kind, name: d.name, text: d.text, progress: d.progress, took: d.took || {}, folded: d.folded, zoom: d.zoom || null, meta: d.meta, created: d.created });
const pageFields = (p: Json): Partial<Doc> => copy({ kind: p.kind, name: p.name, text: p.text, progress: p.progress, took: p.took || {}, folded: p.folded, zoom: p.zoom, meta: p.meta, ...(p.created != null ? { created: p.created } : {}) }) as Partial<Doc>;
/** Every folder, and which one each page is in. They travel in the settings (docs/SYNC.md "Folders"). */
const places = (s: AppState) => Merge.tidyFolders({ list: s.folders ?? [], at: Object.fromEntries(s.docs.filter((d) => d.dir).map((d) => [d.id, d.dir])) });
const uid = () => Math.random().toString(36).slice(2, 10);
const blank = (kind: unknown): Doc => ({ id: uid(), kind: kind === "project" ? "project" : "plan", name: "", text: "", progress: {}, took: {}, folded: {}, zoom: null, created: Date.now(), dir: "", file: null, meta: [] });

interface RunMark { v: AppState["run"]; at?: number }
export function createSyncControl(o: SyncParts): SyncControl {
  const { core, keeper, tabs } = o, origin = o.origin ?? location.origin;
  let composing = false, held = false, timer: ReturnType<typeof setTimeout> | undefined, every: ReturnType<typeof setInterval> | undefined;
  let turns = 0, asking = false, answered = false, askedAt = 0; // asking the server whether it can sync
  let wsAvailable = false, presenceAvailable = false;
  let vaultWs: WsChannel | null = null;
  const roomWs = new Map<string, WsChannel>();
  let chain: Promise<unknown> = Promise.resolve(), running = false, trouble = "", available = false, prices: SyncPrices | null = null, heardAt = 0, usedAt = Date.now(), unsentAt = 0;
  const pendingSynced = new Map<string, { oldText: string; newText: string }>();
  const noteSynced = (id: string, oldText: string, newText: string) => {
    if (oldText === newText) return;
    const prev = pendingSynced.get(id);
    pendingSynced.set(id, { oldText: prev ? prev.oldText : oldText, newText });
  };
  const flushSynced = () => {
    if (!pendingSynced.size) return;
    const items = [...pendingSynced.entries()];
    pendingSynced.clear();
    for (const [id, { oldText, newText }] of items) o.onSyncedText?.(id, oldText, newText);
  };

  const host: SyncHost = {
    pages: () => Object.fromEntries(core.state.docs.map((d) => [d.id, syncPage(d)])),
    order: () => core.state.docs.map((d) => d.id),
    extras: () => ({
      settings: { ...copy(Object.fromEntries(Object.entries(core.state.settings).filter(([k]) => !LOCAL.has(k)))), ...(core.state.folders ? { folders: places(core.state) } : {}) },
      wins: copy(core.state.wins) as unknown as Json, pomoStreak: core.state.pomoStreak || 0, run: copy(core.state.run),
    }),
    apply(vault) {
      const v = vault as { pages: Record<string, Json>; order: string[]; settings?: Json; wins?: AppState["wins"]; pomoStreak?: number; run?: RunMark };
      heardAt = Date.now();
      const before = new Map(core.state.docs.map((d) => [d.id, d.text]));
      core.replace((s) => {
        s.docs = v.order.map((id) => {
          const p = { ...v.pages[id]! }, d = s.docs.find((x) => x.id === id);
          if (!d) return { ...blank(p.kind), ...pageFields(p), zoom: null, id };
          p.zoom = core.zoomAfter(d, p.text as string); // what's open here stays open
          return Merge.same(syncPage(d), p) ? d : Object.assign(d, pageFields(p));
        });
        for (const [k, x] of Object.entries(v.settings ?? {})) if (k !== "folders" && !LOCAL.has(k)) s.settings[k] = copy(x);
        if (v.settings?.folders) {
          const f = Merge.tidyFolders(v.settings.folders);
          s.folders = f.list; s.docs.forEach((d) => { d.dir = f.at[d.id] || ""; });
        }
        if (v.wins) s.wins = copy(v.wins);
        if (v.pomoStreak !== undefined) s.pomoStreak = v.pomoStreak;
        if (v.run) s.run = copy(v.run.v) || null;
      }, "sync");
      for (const d of core.state.docs) {
        const prev = before.get(d.id);
        if (prev != null && prev !== d.text) noteSynced(d.id, prev, d.text);
      }
    },
    page: (id) => { const d = core.doc(id); return d ? syncPage(d) : null; },
    applyPage(id, p) {
      heardAt = Date.now();
      const prev = core.doc(id)?.text;
      core.replace((s) => {
        const d = s.docs.find((x) => x.id === id); if (!d) return;
        // As an edit, so progress, folds and linked checks follow lines that were reworded.
        core.dispatch({ do: "text", docId: id, text: p.text as string });
        d.name = p.name as string;
      }, "sync");
      if (prev != null && typeof p.text === "string" && prev !== p.text) noteSynced(id, prev, p.text);
    },
    addPage(p) {
      const d = { ...blank(p.kind), name: p.name as string, text: p.text as string };
      core.replace((s) => { s.docs.push(d); }, "sync");
      return d.id;
    },
    branch: (id, line) => { const d = core.doc(id); return d && core.branchPage(d, line); },
    title: (kind, text) => core.branchPage({ kind: kind === "project" ? "project" : "plan", text }, 0)?.name ?? "",
    // A page whose timer runs isn't untouched, even with every word as it was.
    untouched: (id) => { const d = core.doc(id); return !!d && core.state.run?.docId !== id && !Object.keys(d.progress || {}).length && o.isSample(d); },
    // Mid-composition or mid-drag, nothing is changed underneath you. Nor once another tab has taken over.
    busy: () => composing || held || !tabs.leading(),
    backup: () => { void o.store.set("backup-before-sync", copy(core.state)).catch(() => {}); },
    changed: () => show(),
    note: (text) => o.say(text, 7000),
    joined: () => tried.never(),
  };
  const client = Sync.createSync({
    host, server: origin, storage: { get: () => keeper.sync.state, set(s) { keeper.sync.state = s; keeper.changed(); } },
    fetch: createWire({ fetch: o.fetch ?? ((u, i) => fetch(u, i)), allowed: () => tabs.leading(), flush: () => keeper.flush() }),
  });

  const presence = createPresence({
    isEnabled: () => wsAvailable && presenceAvailable,
    isHidden: () => document.hidden,
    getLink: (docId) => client.linked(docId),
    getDocIdByRoom: (roomId) => core.state.docs.find((d) => client.linked(d.id)?.r === roomId)?.id ?? null,
    getMyPersonId: (docId) => client.personId(docId),
    getMyName: () => String(core.state.settings.displayName ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40),
    getChannel: (s, r) => roomWs.get(`${s}\0${r}`) ?? null,
  });

  let cachedSyncMeta: { raw: string | null; waiting: boolean; rooms: Array<{ s: string; r: string }> } = { raw: null, waiting: false, rooms: [] };
  const readSyncMeta = () => {
    const raw = keeper.sync.state;
    if (raw === cachedSyncMeta.raw) return cachedSyncMeta;
    let waiting = false;
    const rooms: Array<{ s: string; r: string }> = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { verifier?: unknown; lines?: Record<string, { s?: string; r?: string }> };
        waiting = Boolean(parsed?.verifier);
        for (const entry of Object.values(parsed?.lines ?? {})) {
          if (entry && typeof entry === "object" && entry.s && entry.r) {
            rooms.push({ s: entry.s, r: entry.r });
          }
        }
      } catch {
        /* ignore malformed sync state */
      }
    }
    cachedSyncMeta = { raw, waiting, rooms };
    return cachedSyncMeta;
  };

  const look = (): SyncView => {
    const account = client.account(), st = client.status();
    const waiting = readSyncMeta().waiting;
    return { available, prices, account: account && { ...account }, locked: !!account && !account.key, busy: running, at: st.at, error: trouble || st.error, server: client.server(), links: core.state.docs.flatMap(({ id }) => [...(client.linked(id) ? [id] : []), ...(client.viewOf(id) ? [`${id} view`] : []), ...client.linesOf(id).map((n) => `${id} ${n}`), ...client.together(id).map((n) => `${id} ${n} ${client.pausedLine(id, n) ? "paused" : "together"}`)]), waiting };
  };
  const view = live<SyncView>(look());
  const show = () => { const v = look(); if (!Merge.same(v, view.get())) view.set(v); o.onRosterChange?.(); };

  /** One thing at a time: rounds, signing in, sharing. */
  const queue = <T,>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  let waitingRound = false, checkedAt = 0;
  function round(): Promise<void> {
    if (!tabs.leading() || !client.active()) return Promise.resolve();
    unsentAt = 0; clearTimeout(timer); if (waitingRound) return Promise.resolve();
    // Joins the round that's going: whatever isn't waiting for an answer goes on.
    if (running) { checkedAt = Date.now(); return client.sync(); }
    waitingRound = true; checkedAt = Date.now();
    return queue(async () => {
      waitingRound = false; running = true;
      try {
        trouble = "";
        await client.sync();
      } catch { trouble = "offline"; }
      finally { running = false; checkedAt = Date.now(); flushSynced(); show(); }
    });
  }
  const linkedHere = () => !document.hidden && (!!client.linked(core.state.current) || client.together(core.state.current).length > 0);
  const soon = () => {
    if (!tabs.leading() || !client.active()) return;
    const now = Date.now(); unsentAt ||= now; clearTimeout(timer);
    timer = setTimeout(() => void round(), sendIn({ together: linkedHere() || now - heardAt < 60_000, sinceUnsent: now - unsentAt }));
  };
  const attachChannel = (ch: WsChannel, roomId?: string) => {
    ch.onState((connected) => {
      // Catch up any changes that landed while the socket was down instead of waiting for the 120s fallback.
      if (connected) void round();
      else if (roomId) presence.onDisconnect(roomId);
    });
    ch.onMessage((msg) => {
      if (msg.t === "ver") {
        if (roomId && typeof msg.data === "string") client.pushRoom(roomId, msg.version, msg.data);
        heardAt = Date.now();
        void round();
      } else if (msg.t === "hello" && msg.version > 0) {
        void round();
      } else if (roomId && msg.t === "peers") {
        presence.onPeers(roomId, msg.count, msg.left);
      } else if (roomId && msg.t === "here") {
        presence.onHere(roomId, msg.from, msg.data);
      }
    });
  };

  const activeRooms = (): Array<{ s: string; r: string }> => {
    const out = new Map<string, { s: string; r: string }>();
    for (const d of core.state.docs) {
      const l = client.linked(d.id);
      if (l?.s && l?.r) out.set(`${l.s}\0${l.r}`, { s: l.s, r: l.r });
    }
    for (const rm of readSyncMeta().rooms) out.set(`${rm.s}\0${rm.r}`, rm);
    return [...out.values()];
  };

  const syncChannels = () => {
    if (!wsAvailable || !tabs.leading() || !client.active()) {
      vaultWs?.close(); vaultWs = null;
      for (const ch of roomWs.values()) ch.close();
      roomWs.clear();
      return;
    }
    const acc = client.account();
    if (acc?.token) {
      const wantKey = `vault:${acc.server}`;
      if (!vaultWs || vaultWs.key !== wantKey) {
        vaultWs?.close();
        vaultWs = createWsChannel({ kind: "vault", server: acc.server, token: acc.token });
        attachChannel(vaultWs);
      }
    } else if (vaultWs) {
      vaultWs.close(); vaultWs = null;
    }

    const wanted = new Map<string, { s: string; r: string }>();
    for (const rm of activeRooms()) wanted.set(`${rm.s}\0${rm.r}`, rm);
    for (const [k, ch] of roomWs) {
      if (!wanted.has(k)) {
        ch.close();
        roomWs.delete(k);
        const roomId = k.split("\0")[1];
        if (roomId) presence.onDisconnect(roomId);
      }
    }
    for (const [k, rm] of wanted) {
      if (!roomWs.has(k)) {
        const ch = createWsChannel({ kind: "rooms", server: rm.s, id: rm.r });
        attachChannel(ch, rm.r);
        roomWs.set(k, ch);
      }
    }
  };

  /** True only when EVERY active sync target (account vault + every live link & shared-line room) has an open WS. */
  const wsConnected = (): boolean => {
    const acc = client.account();
    const rooms = activeRooms();
    let needed = 0;
    if (acc?.token) {
      needed++;
      if (!vaultWs?.connected()) return false;
    }
    for (const rm of rooms) {
      needed++;
      if (!roomWs.get(`${rm.s}\0${rm.r}`)?.connected()) return false;
    }
    return needed > 0;
  };

  const act: SyncControl["act"] = async (fn) => {
    await tabs.lead();
    return queue(async () => { try { return await fn(client); } finally { syncChannels(); flushSynced(); show(); await keeper.flush().catch(() => {}); } });
  };

  // A person moved the timer here: this device rings from now on, and its timer is the newest.
  (o.onRun ?? keeper.onRun)(() => { if (tabs.leading()) client.touchedRun(); else void tabs.lead().then(() => client.touchedRun(), () => {}); });
  const unsubscribe = core.subscribe((why) => {
    syncChannels();
    presence.refresh(core.state.current, false);
    if (why === "sync") return;
    if (tabs.leading()) client.follow();
    soon();
  });

  const off = new AbortController(), on = (t: string, f: () => void, target: EventTarget = window) => target.addEventListener(t, f, { capture: true, signal: off.signal });
  return {
    view, client, round, act,
    presence: presence.view,
    setHere: (docId, line, words) => presence.setLine(docId, line, words),
    setAway: (docId) => presence.setAway(docId),
    quiet: () => client.quiet(),
    wsConnected,
    reload() { client.reload(); syncChannels(); show(); },
    changedBeside({ run, typed }) { if (!tabs.leading()) return; if (run) client.touchedRun(); client.follow(typed); soon(); },
    recheck: () => { available = false; wsAvailable = false; presenceAvailable = false; syncChannels(); void check(); }, // any answer still on its way is from the old address
    start() {
      on("pointerdown", () => { held = true; usedAt = Date.now(); }); on("keydown", () => { usedAt = Date.now(); });
      for (const t of ["pointerup", "pointercancel", "blur"]) on(t, () => { held = false; });
      on("compositionstart", () => { composing = true; }, document);
      on("compositionend", () => { composing = false; }, document);
      on("visibilitychange", () => { if (document.hidden) presence.setAway(core.state.current); else presence.refresh(core.state.current, true); }, document);
      on("pagehide", () => { presence.setAway(core.state.current); });
      on("online", () => { if (!available) void check(); syncChannels(); void round(); }); on("focus", () => { usedAt = Date.now(); askAgain(FOCUS_MS); syncChannels(); presence.refresh(core.state.current, true); void round(); });
      every = setInterval(() => {
        if (!answered && !document.hidden) askAgain(ASK_MS);
        if (waitingRound || !tabs.leading() || !client.active()) return;
        const now = Date.now();
        if (now - checkedAt >= syncEvery({
          visible: !document.hidden, sinceHeard: now - heardAt, sinceUsed: now - usedAt, linked: linkedHere(), running: core.state.run?.phase === "running",
          remainingMs: core.clock()?.remainingMs ?? Infinity, rings: !!client.account() && !client.quiet(),
          wsConnected: wsConnected(),
        })) void round();
      }, LOOK_MS);
      void round();
      void check();
    },
    stop() {
      off.abort(); clearInterval(every); clearTimeout(timer); unsubscribe();
      presence.stop();
      vaultWs?.close(); vaultWs = null;
      for (const ch of roomWs.values()) ch.close();
      roomWs.clear();
    },
  };
  /** The server that sent the page says whether it can sync; a plain static host can't. No answer isn't a no: it's asked
   *  again on coming online, on focus, and every minute while someone's looking. */
  async function check() {
    const turn = ++turns; asking = true; answered = false; askedAt = Date.now();
    let yes = false, said = false, hasWs = false, hasPresence = false, cost: SyncPrices | null = null;
    try {
      const r = await (o.fetch ?? fetch)(`${client.server()}/api/config`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
      said = r.status < 500 && r.status !== 429;
      const c = (await r.json()) as Json;
      yes = r.ok && !!c.dynadoro; hasWs = r.ok && !!c.ws; hasPresence = r.ok && !!c.presence; cost = (c.billing as SyncPrices | undefined) ?? null;
    } catch { /* offline, or a page that isn't the server's */ }
    if (turn !== turns) return;
    asking = false; answered = said; available = yes; wsAvailable = hasWs; presenceAvailable = hasPresence; prices = cost; syncChannels(); show();
  }
  function askAgain(gap: number) { if (!available && !asking && Date.now() - askedAt >= gap) void check(); }
}
