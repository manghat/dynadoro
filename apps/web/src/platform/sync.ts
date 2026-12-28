// Account sync and live links: what `syncHost` and the code around it do in web/app.js, on the core. The engine and
// the merge rules are the shipped ones (packages/sync). Off until you sign in or make a link.
import type { AppState, Core, Doc } from "@dynadoro/core";
import { createWire, Merge, Sync, type SyncAccount, type SyncClient, type SyncHost } from "@dynadoro/sync";
import type { Keeper } from "@/state/keeper";
import { live, type Live } from "@/state/live";
import type { Store } from "@/state/store";
import type { Tabs } from "@/state/tabs";

type Json = Record<string, unknown>;
/** These belong to one machine or one window, so they don't follow you (web/app.js LOCAL_SETTINGS). */
const LOCAL = new Set(["pal", "popStyle", "barStyle", "barTitle", "autoUpdate", "sideHidden", "zoom"]);
const LOOK_MS = 500, ASK_MS = 60_000, FOCUS_MS = 5000, TIMEOUT = 25_000;
/** How long to leave between checks: the shipped app's rules (docs/SYNC.md "How often it checks"). Edits, focus and
 *  coming back online don't wait for it. Each check costs the server something and nearly all find nothing. */
export function syncEvery(o: {
  visible: boolean; /** ms since something arrived from elsewhere */ sinceHeard: number; /** ms since a key, a click or coming back */ sinceUsed: number;
  /** The page that's open has a live link. */ linked: boolean; running: boolean; remainingMs: number; rings: boolean;
}): number {
  if (o.visible && o.sinceHeard < 20_000) return 2000; // someone is at it right now
  if (o.visible && (o.linked || o.sinceHeard < 60_000)) return 4000;
  if (o.running && o.remainingMs < 45_000 && o.rings) return 4000; // about to ring: a pause elsewhere has to get here first
  if ((o.visible && Math.min(o.sinceUsed, o.sinceHeard) < 300_000) || o.sinceHeard < 60_000) return 10_000;
  return o.visible || o.running ? 30_000 : 120_000;
}
/** How long until an edit is sent: at a pause in the typing, and without one every few seconds. Sooner when someone's likely watching. */
export const sendIn = (o: { together: boolean; sinceUnsent: number }): number => Math.max(0, Math.min(o.together ? 300 : 900, (o.together ? 1500 : 4000) - o.sinceUnsent));
const copy = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export interface SyncView {
  /** The server that sent this page can sync. */
  available: boolean; account: SyncAccount | null; locked: boolean; busy: boolean;
  at: number; error: string; server: string; links: string[];
  /** A sign-in was started here and hasn't come back. */
  waiting: boolean;
}
export interface SyncParts {
  core: Core; keeper: Keeper; tabs: Tabs; store: Store;
  say(text: string, ms?: number): void;
  isSample(d: Doc): boolean;
  fetch?: typeof fetch; origin?: string;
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
  start(): void; stop(): void;
}

const syncPage = (d: Doc): Json => copy({ kind: d.kind, name: d.name, text: d.text, progress: d.progress, took: d.took || {}, folded: d.folded, zoom: d.zoom || null, meta: d.meta, created: d.created });
const pageFields = (p: Json): Partial<Doc> => copy({ kind: p.kind, name: p.name, text: p.text, progress: p.progress, took: p.took || {}, folded: p.folded, zoom: p.zoom, meta: p.meta, ...(p.created != null ? { created: p.created } : {}) }) as Partial<Doc>;
const uid = () => Math.random().toString(36).slice(2, 10);
const blank = (kind: unknown): Doc => ({ id: uid(), kind: kind === "project" ? "project" : "plan", name: "", text: "", progress: {}, took: {}, folded: {}, zoom: null, created: Date.now(), file: null, meta: [] });

interface RunMark { v: AppState["run"]; at?: number }
/** Only for joining an account: the client then takes the account's timer over this device's, even when the account has none. There's
 *  one timer, whoever touched it last, so a newer one going here stays. If its page made way for the same page from the
 *  account, it goes on there. Null: the account's is right. */
function newerRun(mine: { pages: Record<string, Json>; run?: RunMark }, v: { pages: Record<string, Json>; run?: RunMark }): AppState["run"] {
  const run = mine.run?.v; if (!run || run.phase === "done" || !v.run || Merge.same(run, v.run.v) || (mine.run!.at ?? 0) <= (v.run.at ?? 0)) return null;
  const was = mine.pages[run.docId], twin = (p: Json) => !!was && p.kind === was.kind && p.name === was.name && p.text === was.text;
  const docId = v.pages[run.docId] ? run.docId : Object.keys(v.pages).find((id) => twin(v.pages[id]!));
  return docId ? { ...copy(run), docId } : null;
}

export function createSyncControl(o: SyncParts): SyncControl {
  const { core, keeper, tabs } = o, origin = o.origin ?? location.origin;
  let composing = false, held = false, timer: ReturnType<typeof setTimeout> | undefined, every: ReturnType<typeof setInterval> | undefined;
  let turns = 0, asking = false, answered = false, askedAt = 0; // asking the server whether it can sync
  let chain: Promise<unknown> = Promise.resolve(), running = false, trouble = "", available = false, keptRun = false, heardAt = 0, usedAt = Date.now(), unsentAt = 0;

  // A key and nothing agreed yet. After that a change to the timer is told by what was agreed, never by two devices' clocks:
  // End on a phone that runs ten seconds slow still ends it here.
  const joining = () => { try { const st = JSON.parse(keeper.sync.state ?? "{}") as { account?: { key?: string | null } | null; base?: unknown }; return !!st.account?.key && !st.base; } catch { return false; } };
  const host: SyncHost = {
    pages: () => Object.fromEntries(core.state.docs.map((d) => [d.id, syncPage(d)])),
    order: () => core.state.docs.map((d) => d.id),
    extras: () => ({
      settings: copy(Object.fromEntries(Object.entries(core.state.settings).filter(([k]) => !LOCAL.has(k)))),
      wins: copy(core.state.wins) as unknown as Json, pomoStreak: core.state.pomoStreak || 0, run: copy(core.state.run),
    }),
    apply(vault, before) {
      const v = vault as { pages: Record<string, Json>; order: string[]; settings?: Json; wins?: AppState["wins"]; pomoStreak?: number; run?: RunMark };
      heardAt = Date.now();
      const kept = joining() && newerRun(before as { pages: Record<string, Json>; run?: RunMark }, v);
      core.replace((s) => {
        s.docs = v.order.map((id) => {
          const p = v.pages[id]!, d = s.docs.find((x) => x.id === id);
          if (!d) return { ...blank(p.kind), ...pageFields(p), id };
          return Merge.same(syncPage(d), p) ? d : Object.assign(d, pageFields(p));
        });
        for (const [k, x] of Object.entries(v.settings ?? {})) if (!LOCAL.has(k)) s.settings[k] = copy(x);
        if (v.wins) s.wins = copy(v.wins);
        if (v.pomoStreak !== undefined) s.pomoStreak = v.pomoStreak;
        if (kept) s.run = kept; else if (v.run) s.run = copy(v.run.v) || null;
      }, "sync");
      if (kept) keptRun = true;
    },
    page: (id) => { const d = core.doc(id); return d ? syncPage(d) : null; },
    applyPage(id, p) {
      heardAt = Date.now();
      core.replace((s) => {
        const d = s.docs.find((x) => x.id === id); if (!d) return;
        // As an edit, so progress, folds and linked checks follow lines that were reworded.
        core.dispatch({ do: "text", docId: id, text: p.text as string });
        d.name = p.name as string;
      }, "sync");
    },
    addPage(p) {
      const d = { ...blank(p.kind), name: p.name as string, text: p.text as string };
      core.replace((s) => { s.docs.push(d); }, "sync");
      return d.id;
    },
    // A page whose timer runs isn't untouched, even with every word as it was.
    untouched: (id) => { const d = core.doc(id); return !!d && core.state.run?.docId !== id && !Object.keys(d.progress || {}).length && o.isSample(d); },
    // Mid-composition or mid-drag, nothing is changed underneath you. Nor once another tab has taken over.
    busy: () => composing || held || !tabs.leading(),
    backup: () => { void o.store.set("backup-before-sync", copy(core.state)).catch(() => {}); },
    changed: () => show(),
    note: (text) => o.say(text, 7000),
  };
  const client = Sync.createSync({
    host, server: origin, storage: { get: () => keeper.sync.state, set(s) { keeper.sync.state = s; keeper.changed(); } },
    fetch: createWire({ fetch: o.fetch ?? ((u, i) => fetch(u, i)), allowed: () => tabs.leading(), flush: () => keeper.flush() }),
  });

  const look = (): SyncView => {
    const account = client.account(), st = client.status();
    let waiting = false; try { waiting = !!(JSON.parse(keeper.sync.state ?? "{}") as Json).verifier; } catch { /* not signed in */ }
    return { available, account: account && { ...account }, locked: !!account && !account.key, busy: running, at: st.at, error: trouble || st.error, server: client.server(), links: core.state.docs.map((d) => d.id).filter((id) => client.linked(id)), waiting };
  };
  const view = live<SyncView>(look());
  const show = () => { const v = look(); if (!Merge.same(v, view.get())) view.set(v); };

  /** One thing at a time: rounds, signing in, sharing. */
  const queue = <T,>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  let waitingRound = false, checkedAt = 0;
  function round(): Promise<void> {
    if (!tabs.leading() || !client.active()) return Promise.resolve();
    unsentAt = 0; clearTimeout(timer); if (waitingRound) return Promise.resolve();
    waitingRound = true; checkedAt = Date.now();
    return queue(async () => {
      waitingRound = false; running = true;
      try {
        trouble = "";
        await client.sync();
        ours();
      } catch { trouble = "offline"; }
      finally { running = false; checkedAt = Date.now(); show(); }
    });
  }
  const linkedHere = () => !document.hidden && !!client.linked(core.state.current);
  const soon = () => {
    if (!tabs.leading() || !client.active()) return;
    const now = Date.now(); unsentAt ||= now; clearTimeout(timer);
    timer = setTimeout(() => void round(), sendIn({ together: linkedHere() || now - heardAt < 60_000, sinceUnsent: now - unsentAt }));
  };
  /** Joining kept this device's timer, but the client thinks the account's won. Say it's ours, and send it. */
  const ours = () => { if (keptRun) { keptRun = false; client.touchedRun(); soon(); } };
  const act: SyncControl["act"] = async (fn) => {
    await tabs.lead();
    return queue(async () => { try { return await fn(client); } finally { ours(); show(); await keeper.flush().catch(() => {}); } });
  };

  // A person moved the timer here: this device rings from now on, and its timer is the newest.
  keeper.onRun(() => { if (tabs.leading()) client.touchedRun(); else void tabs.lead().then(() => client.touchedRun(), () => {}); });
  const unsubscribe = core.subscribe((why) => { if (why !== "sync") soon(); });

  const off = new AbortController(), on = (t: string, f: () => void, target: EventTarget = window) => target.addEventListener(t, f, { capture: true, signal: off.signal });
  return {
    view, client, round, act,
    quiet: () => client.quiet(),
    reload() { client.reload(); show(); },
    recheck: () => { available = false; void check(); }, // any answer still on its way is from the old address
    start() {
      on("pointerdown", () => { held = true; usedAt = Date.now(); }); on("keydown", () => { usedAt = Date.now(); });
      for (const t of ["pointerup", "pointercancel", "blur"]) on(t, () => { held = false; });
      on("compositionstart", () => { composing = true; }, document);
      on("compositionend", () => { composing = false; }, document);
      on("online", () => { if (!available) void check(); void round(); }); on("focus", () => { usedAt = Date.now(); askAgain(FOCUS_MS); void round(); });
      every = setInterval(() => {
        if (!answered && !document.hidden) askAgain(ASK_MS);
        if (running || waitingRound || !tabs.leading() || !client.active()) return;
        const now = Date.now();
        if (now - checkedAt >= syncEvery({
          visible: !document.hidden, sinceHeard: now - heardAt, sinceUsed: now - usedAt, linked: linkedHere(), running: core.state.run?.phase === "running",
          remainingMs: core.clock()?.remainingMs ?? Infinity, rings: !!client.account() && !client.quiet(),
        })) void round();
      }, LOOK_MS);
      void round();
      void check();
    },
    stop() { off.abort(); clearInterval(every); clearTimeout(timer); unsubscribe(); },
  };
  /** The server that sent the page says whether it can sync; a plain static host can't. No answer isn't a no: it's asked
   *  again on coming online, on focus, and every minute while someone's looking. */
  async function check() {
    const turn = ++turns; asking = true; answered = false; askedAt = Date.now();
    let yes = false, said = false;
    try {
      const r = await (o.fetch ?? fetch)(`${client.server()}/api/config`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
      said = r.status < 500 && r.status !== 429;
      yes = r.ok && !!((await r.json()) as Json).dynadoro;
    } catch { /* offline, or a page that isn't the server's */ }
    if (turn !== turns) return;
    asking = false; answered = said; available = yes; show();
  }
  function askAgain(gap: number) { if (!available && !asking && Date.now() - askedAt >= gap) void check(); }
}
