// Coming from the old web app (docs/WEBAPP.md): same address, so its pages, settings, running timer and sync session
// are in localStorage. They are copied here together and checked; the old keys are only ever read. What was copied is
// remembered, so a second run changes nothing, and anything the old app writes later (a tab left open) is merged in.
import type { AppState } from "@dynadoro/core";
import { mergePacks, pack, unpack, type Pack } from "./pack";
import type { Store, Stored, SyncState } from "./store";

export const OLD = { state: "tempo.v2", older: "tempo.v1", sync: "dynadoro.sync" };
type Keys = Pick<Storage, "getItem">;
type Migrate = (saved: unknown) => AppState;
/** The old app's strings as they were copied, kept to compare against. */
interface Moved { state: string; sync: string | null; at: number }

const parse = (s: string | null): unknown => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
/** An older copy has no time for its timer: its own last action is the best there is. */
const touched = (s: AppState) => Math.max(0, ...[s.run?.startedAt, s.run?.segStart, s.run?.pausedAt, s.run?.finishedAt].map((x) => Number(x) || 0));

export interface Arrival { stored: Stored | null; /** What to say or do about it. */ from: "nothing" | "old" | "here" }
/** Loads what's saved here, bringing over the old app's pages first if there are any that weren't yet. */
export async function moveIn(store: Store, old: Keys | null, migrate: Migrate, tab: string): Promise<Arrival> {
  let raw: string | null = null, sync: string | null = null;
  try { raw = old?.getItem(OLD.state) || old?.getItem(OLD.older) || null; sync = old?.getItem(OLD.sync) || null; } catch { /* storage is blocked */ }
  for (let tries = 0; ; tries++) {
    const here = await store.read(), moved = await store.get<Moved>("moved");
    const saved = parse(raw), nothing: Arrival = { stored: here, from: here ? "here" : "nothing" };
    if (!raw || !saved) return nothing;
    // The old session comes over if there's none here, and it isn't the one that came before (signing out here holds).
    const login = session(sync), bring = !!login && login !== session(moved?.sync ?? null) && !session(here?.sync.state ?? null);
    if (moved?.state === raw && !bring) return nothing;
    const theirs = packed(saved, migrate);
    const next = here ? mergePacks(moved ? packed(parse(moved.state), migrate) : null, here.pack, theirs) : theirs;
    const keep: SyncState = bring || !here ? { state: parse(sync) ? sync : null, sent: null } : here.sync;
    // `moving` takes the lead, since only the leader writes sync state; whoever led finds out and reads it again.
    const wrote = await store.write({ rev: here?.head.rev ?? 0, tab, base: here?.pack ?? null, pack: next, sync: bring || !here ? keep : null, moving: bring || !here, also: { moved: { state: raw, sync, at: Date.now() } satisfies Moved } });
    if (wrote.ok) return { stored: { head: { rev: wrote.rev, leader: wrote.led ? tab : (here?.head.leader ?? null) }, pack: next, sync: keep }, from: "old" };
    if (tries > 4) throw new Error("another tab keeps writing");
  }
}
/** Who is signed in and what is shared, or null for neither. Not the whole string: that changes with every sync. */
function session(s: string | null): string | null {
  const st = parse(s) as { account?: { token?: string } | null; links?: Record<string, { r: string }> } | null;
  const links = Object.values(st?.links ?? {}).map((l) => l.r).sort();
  return st?.account || links.length ? JSON.stringify([st?.account?.token ?? null, links]) : null;
}
// `migrate` makes ids for what has none (v1), so one string must always give the same pack: cached.
const cache = new Map<string, Pack>();
function packed(saved: unknown, migrate: Migrate): Pack {
  const key = JSON.stringify(saved), hit = cache.get(key); if (hit) return hit;
  const s = migrate(JSON.parse(key)), p = pack(s, touched(s));
  cache.set(key, p);
  return p;
}
export { unpack };
