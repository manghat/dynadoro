// sync.ts, with the engine under it, for someone who has never used it: fetched just after the page is up, so it
// doesn't slow the first screen. Until it's here this stands in for it: not signed in, nothing shared. With an account,
// a link or a sign-in on its way it isn't late at all: index.ts fetches it before anything starts (`used`).
import type { SyncClient } from "@dynadoro/sync";
import { live } from "@/state/live";
import type { PeerPresence } from "@/shell/ports";
import type { SyncControl, SyncParts, SyncView } from "./sync";

export interface LateSync extends SyncControl {
  /** Once the real one is here. Throws if it can't be fetched. */
  ready(): Promise<void>;
}
export type SyncCode = Pick<typeof import("./sync"), "createSyncControl">;
export const syncCode = (): Promise<SyncCode> => import("./sync");
/** Once the page is drawn, and well before anyone gets to Share. */
const AFTER = 30, AGAIN = 15_000;

/** What the engine writes down before anyone has used it: this device's name, and who last moved the timer. */
const OWN = new Set(["device", "runAt", "ringer", "nameAt", "lastName"]);
const empty = (v: unknown) => !v || (typeof v === "object" && !Object.keys(v).length);
/** Whether there's anything in the engine's state to keep in step: an account, a link, a sign-in on its way, a server of
 *  your own. Anything it doesn't know counts. */
export function used(state: string | null | undefined): boolean {
  if (!state) return false;
  try { return Object.entries(JSON.parse(state) as object).some(([k, v]) => !OWN.has(k) && !empty(v)); } catch { return true; }
}

export function lateSync(o: SyncParts, code: SyncCode | null, load: () => Promise<SyncCode> = syncCode): LateSync {
  const origin = o.origin ?? location.origin;
  let real: SyncControl | null = null, coming: Promise<SyncControl> | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  let started = false, stopped = false, moved = false, touched: (() => void) | null = null;
  const view = live<SyncView>({ available: false, prices: null, account: null, locked: false, busy: false, at: 0, error: "", server: origin, links: [], waiting: false });
  const presence = live<Record<string, PeerPresence[]>>({});
  let lastHere: { docId: string; line: number; words: string } | null = null;
  const nobody: Partial<SyncClient> = {
    linked: () => null, viewOf: () => null, lineOf: () => null, pausedLine: () => null, together: () => [], linesOf: () => [],
    active: () => false, account: () => null, quiet: () => false, server: () => origin, personId: () => null, people: () => ({}),
  };
  // Asked for here and not when the code comes, so it stays ahead of whoever else listens (index.ts: push).
  o.keeper.onRun(() => { if (touched) touched(); else moved = true; });

  function use({ createSyncControl }: SyncCode): SyncControl {
    const s = (real = createSyncControl({ ...o, onRun: (fn) => { touched = fn; } })), show = () => view.set(s.view.get());
    s.view.subscribe(show); show();
    s.presence.subscribe(() => presence.set(s.presence.get())); presence.set(s.presence.get());
    if (lastHere) s.setHere(lastHere.docId, lastHere.line, lastHere.words);
    if (moved) { moved = false; touched?.(); }
    if (started) s.start();
    return s;
  }
  function fetch(): Promise<SyncControl> {
    if (real) return Promise.resolve(real);
    clearTimeout(timer);
    return (coming ??= load().then((c) => { if (stopped) throw new Error("closed"); return use(c); }).catch((e: unknown) => { coming = null; if (!stopped) later(AGAIN); throw e; }));
  }
  function later(ms: number) { clearTimeout(timer); timer = setTimeout(() => void fetch().catch(() => {}), ms); }
  const online = () => { if (!real) void fetch().catch(() => {}); };
  if (code) use(code);

  return {
    view,
    presence,
    setHere(docId, line, words) { lastHere = { docId, line, words }; real?.setHere(docId, line, words); },
    setAway(docId) { if (lastHere?.docId === docId) lastHere = null; real?.setAway(docId); },
    get client() { return real?.client ?? (nobody as SyncClient); },
    ready: async () => { await fetch(); },
    quiet: () => real?.quiet() ?? false,
    round: () => real?.round() ?? Promise.resolve(),
    act: async (fn) => (await fetch()).act(fn),
    reload() { if (real) real.reload(); else if (used(o.keeper.sync.state)) void fetch().catch(() => {}); }, // signed in or shared in another tab
    recheck() { real?.recheck(); }, // it asks when it starts
    changedBeside(c) { if (real) real.changedBeside(c); else if (c.run) moved = true; },
    wsConnected: () => real?.wsConnected?.() ?? false,
    start() { started = true; if (real) real.start(); else { addEventListener("online", online); later(AFTER); } },
    stop() { stopped = true; clearTimeout(timer); removeEventListener("online", online); real?.stop(); },
  };
}
