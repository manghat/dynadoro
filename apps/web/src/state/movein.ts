// Coming from the old web app (docs/WEBAPP.md): same address, so its pages, settings, running timer and sync session
// are in localStorage. They are copied here together and checked; the old keys are only ever read. What was copied is
// remembered, so a second run changes nothing, and anything the old app writes later (a tab left open) is merged in.
import type { AppState } from "@dynadoro/core";
import { mergePacks, pack, samePack, unpack, type Pack } from "./pack";
import type { Store, Stored } from "./store";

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
    const saved = parse(raw), session = parse(sync) ? sync : null;
    if (!raw || !saved || moved?.state === raw) return { stored: here, from: here ? "here" : "nothing" };
    const theirs = packed(saved, migrate);
    let next = theirs, keep = here?.sync ?? { state: session, sent: null };
    if (here) {
      const base = moved ? packed(parse(moved.state), migrate) : null;
      next = mergePacks(base, here.pack, theirs);
      if (!here.sync.state && !moved) keep = { state: session, sent: null };
    }
    if (!here) await store.claim(tab); // sync state is the leader's to write; nobody leads an empty database
    const wrote = await store.write({ rev: here?.head.rev ?? 0, tab, base: here?.pack ?? null, pack: next, sync: keep, also: { moved: { state: raw, sync, at: Date.now() } satisfies Moved } });
    if (!wrote.ok) { if (tries > 4) throw new Error("another tab keeps writing"); continue; }
    const check = await store.read();
    if (!check || !samePack(check.pack, next) || check.sync.state !== keep.state) throw new Error("the copy didn't read back the same");
    return { stored: check, from: "old" };
  }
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
