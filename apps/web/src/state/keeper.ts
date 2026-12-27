// Keeps the core and the disk the same: saves within 150 ms of a change, takes in what other tabs saved, and carries
// the sync client's state in the same write as the pages. See store.ts and pack.ts for the rules it relies on.
import type { AppState, Core } from "@dynadoro/core";
import { live, type Live } from "./live";
import { mergePacks, pack, restore, runAtOf, samePack, unpack, unsaved, type Pack, type Unsaved } from "./pack";
import type { Store, Stored } from "./store";

/** "memory": this browser isn't keeping anything. "full": the last save didn't fit; still trying. */
export type StorageHealth = "ok" | "memory" | "full" | "failing";
const SAVE_MS = 150, RETRY_MS = 5000, LEFT = "dynadoro.unsaved.";

export interface Keeper {
  readonly health: Live<StorageHealth>;
  /** The sync client's strings. Setting one and calling `changed()` saves it with the pages. */
  readonly sync: { state: string | null; sent: string | null };
  changed(): void;
  /** Everything up to now is on disk (or this throws). */
  flush(): Promise<void>;
  /** Read what another tab saved and combine it with what's here. */
  refresh(withSync?: boolean): Promise<void>;
  /** The tab may be about to go: start a save, and leave a note a new tab can finish from. */
  leaving(): void;
  back(): void;
  /** A person moved the timer in this tab. */
  onRun(fn: () => void): void;
  close(): void;
}

export function createKeeper(o: {
  core: Core; store: Store; memory: boolean; stored: Stored | null; tab: string;
  notes?: Storage | null; saved(rev: number): void; lostLead(): void; now?(): number;
}): Keeper {
  const { core, store, tab } = o, now = o.now ?? Date.now, notes = o.notes ?? null;
  const health = live<StorageHealth>(o.memory ? "memory" : "ok");
  // `seen` is what the disk held when this tab last read or wrote it: the common ground for merging.
  let seen: Pack | null = o.stored?.pack ?? null, rev = o.stored?.head.rev ?? 0, runAt = seen ? runAtOf(seen) : 0;
  let timer: ReturnType<typeof setTimeout> | undefined, busy: Promise<void> | null = null, dirty = false, syncDirty = false, closed = false, left: Pack | null = null;
  const sync = { state: o.stored?.sync.state ?? null, sent: o.stored?.sync.sent ?? null };
  const runFns = new Set<() => void>();
  const mark = (s: AppState) => (s.run ? JSON.stringify({ ...s.run, toast: null }) : "");
  let run = mark(core.state);
  const current = () => pack(core.state, runAt);

  // Only what a person did makes this timer the newest. The clock moving it on doesn't: a tab that slept an hour would
  // otherwise bring back a timer someone ended meanwhile.
  const stop = core.subscribe((why) => {
    const m = mark(core.state);
    if (m !== run) { run = m; if (why === "local") { runAt = now(); for (const f of runFns) f(); } }
    dirty = true; schedule(SAVE_MS);
  });
  // Not a debounce: someone typing without a pause is saved every 150 ms, not when they stop.
  function schedule(ms: number) { if (timer === undefined && !closed) timer = setTimeout(() => { timer = undefined; void save().catch(() => {}); }, ms); }

  /** Make the core hold `next`, keeping the page objects that didn't change. */
  function put(next: Pack, was: Pack) {
    if (samePack(next, was)) return;
    const to = unpack(next);
    core.replace((s) => {
      const have = new Map(s.docs.map((d) => [d.id, d]));
      s.docs = to.docs.map((d) => {
        const mine = have.get(d.id);
        if (!mine || was.pages[d.id] === next.pages[d.id]) return mine ?? d;
        for (const k of Object.keys(mine)) if (!(k in d)) delete (mine as unknown as Record<string, unknown>)[k];
        return Object.assign(mine, d);
      });
      const { docs: _docs, ...rest } = to;
      Object.assign(s, rest);
    }, "sync");
    run = mark(core.state);
  }
  function take(s: Stored) {
    // Fewer revisions than we've seen: the browser cleared the disk and someone started over. Nothing missing there was deleted.
    if (s.head.rev < rev) seen = null;
    const mine = current(), next = mergePacks(seen, mine, s.pack);
    seen = s.pack; rev = s.head.rev; runAt = runAtOf(next);
    put(next, mine);
    if (!samePack(current(), s.pack)) dirty = true;
  }

  async function write(): Promise<void> {
    for (let tries = 0; dirty || syncDirty; tries++) {
      // Taken in one go, with no await between them: the pages and what sync agreed about them.
      const mine = current(), also = syncDirty ? { ...sync } : null, base = seen;
      dirty = false; syncDirty = false;
      if (!also && base && samePack(mine, base)) break;
      try {
        const w = await store.write({ rev, tab, base, pack: mine, sync: also });
        if (!w.ok) {
          if (tries > 20) throw new Error("another tab keeps writing");
          dirty = true; syncDirty ||= !!also;
          const s = await store.read(); if (s) take(s); else { seen = null; rev = 0; }
          continue;
        }
        seen = mine; rev = w.rev; left = null; forget();
        if (!o.memory) health.set("ok");
        o.saved(rev);
        if (also && !w.led) o.lostLead();
      } catch (e) {
        dirty = true; syncDirty ||= !!also;
        if (!o.memory) health.set((e as Error)?.name === "QuotaExceededError" ? "full" : "failing");
        schedule(RETRY_MS);
        throw e;
      }
    }
  }
  /** One write at a time; whatever changes meanwhile goes in the next. */
  function save(): Promise<void> {
    clearTimeout(timer); timer = undefined;
    return (busy = (busy ?? Promise.resolve()).catch(() => {}).then(write));
  }
  const forget = () => { try { notes?.removeItem(LEFT + tab); } catch { /* nothing to forget */ } };

  return {
    health, sync,
    changed() { syncDirty = true; schedule(SAVE_MS); },
    flush: save,
    // In line with the writes, so a read can't be overtaken by one.
    refresh: (withSync) => (busy = (busy ?? Promise.resolve()).catch(() => {}).then(async () => {
      const s = await store.read(); if (!s) return;
      if (s.head.rev > rev) take(s);
      if (withSync) { sync.state = s.sync.state; sync.sent = s.sync.sent; syncDirty = false; }
      if (dirty) schedule(SAVE_MS);
    })),
    leaving() {
      if (!dirty && !busy) return;
      const mine = current();
      if (seen && !samePack(mine, seen)) { try { notes?.setItem(LEFT + tab, JSON.stringify(unsaved(rev, seen, mine))); left = mine; } catch { /* no room: the save below is on its way */ } }
      void save().catch(() => {});
    },
    // Back from the browser's back/forward cache: if a newer tab finished the save, that's now common ground.
    back() { try { if (left && notes && notes.getItem(LEFT + tab) === null) seen = left; } catch { /* storage is blocked */ } left = null; },
    onRun(fn) { runFns.add(fn); },
    close() { closed = true; clearTimeout(timer); stop(); },
  };
}

/** Finish what closed tabs couldn't. Returns the state with their changes in it, and clears their notes once it's saved. */
export async function finishLeft(store: Store, stored: Stored, notes: Storage | null, tab: string): Promise<Stored> {
  if (!notes) return stored;
  let keys: string[] = [];
  try { keys = Object.keys(notes).filter((k) => k.startsWith(LEFT)); } catch { return stored; }
  for (const k of keys) {
    let u: Unsaved | null = null;
    try { u = JSON.parse(notes.getItem(k) ?? "null") as Unsaved | null; } catch { /* cut short while closing: what was saved stands */ }
    for (let tries = 0; u && tries < 5; tries++) {
      const next = restore(u, stored.pack);
      if (samePack(next, stored.pack)) break;
      const w = await store.write({ rev: stored.head.rev, tab, base: stored.pack, pack: next, sync: null });
      if (w.ok) { stored = { ...stored, pack: next, head: { ...stored.head, rev: w.rev } }; break; }
      const again = await store.read(); if (!again) return stored;
      stored = again;
      if (tries === 4) return stored; // its note stays for the next visit
    }
    notes.removeItem(k);
  }
  return stored;
}
