// The app's state as it's stored: one string per page and one for the rest, so typing writes one page. And the merge
// for when two copies moved apart (two tabs, a save the last tab couldn't finish, the old app still open somewhere).
// It is the sync merge: what either side wrote is kept.
import type { AppState, Doc } from "@dynadoro/core";
import { Merge } from "@dynadoro/sync/merge";

type Json = Record<string, unknown>;
/** Everything but the pages. `runAt`: when a person or the clock last moved the timer, so the newer one wins. */
interface Rest { state: Json; order: string[]; runAt: number }
export interface Pack { pages: Record<string, string>; rest: string }

export function pack(state: AppState, runAt: number): Pack {
  const { docs, ...rest } = state;
  return {
    pages: Object.fromEntries(docs.map((d) => [d.id, JSON.stringify(d)])),
    rest: JSON.stringify({ state: rest, order: docs.map((d) => d.id), runAt } satisfies Rest),
  };
}
const restOf = (p: Pack): Rest => JSON.parse(p.rest) as Rest;
export const runAtOf = (p: Pack): number => restOf(p).runAt || 0;

/** Back to the app's shape. Pages the list doesn't name still count: nothing stored is dropped because an index was off. */
export function unpack(p: Pack): AppState {
  const { state, order } = restOf(p);
  const ids = [...order.filter((id) => p.pages[id]), ...Object.keys(p.pages).filter((id) => !order.includes(id))];
  return { ...state, docs: ids.map((id) => JSON.parse(p.pages[id]!) as Doc) } as unknown as AppState;
}
export const samePack = (a: Pack, b: Pack): boolean => {
  const x = Object.keys(a.pages);
  return a.rest === b.rest && x.length === Object.keys(b.pages).length && x.every((id) => a.pages[id] === b.pages[id]);
};

/** `base` is what both copies came from; null when that isn't known (then nothing counts as deleted). */
export function mergePacks(base: Pack | null, mine: Pack, theirs: Pack): Pack {
  if (samePack(mine, theirs)) return mine;
  if (base && samePack(mine, base)) return keepPlace(theirs, mine);
  if (base && samePack(theirs, base)) return mine;
  const pages: Record<string, string> = {}, b: Json = {}, m: Json = {}, t: Json = {};
  for (const id of new Set([...Object.keys(mine.pages), ...Object.keys(theirs.pages)])) {
    if (mine.pages[id] === theirs.pages[id]) { pages[id] = mine.pages[id]!; continue; }
    if (base?.pages[id]) b[id] = JSON.parse(base.pages[id]);
    if (mine.pages[id]) m[id] = JSON.parse(mine.pages[id]);
    if (theirs.pages[id]) t[id] = JSON.parse(theirs.pages[id]);
  }
  const B = base ? restOf(base) : null, M = restOf(mine), T = restOf(theirs);
  const part = (r: Rest, docs: Json) => ({ pages: docs, order: r.order, settings: r.state.settings, wins: r.state.wins, pomoStreak: r.state.pomoStreak, run: { v: r.state.run ?? null, at: r.runAt } });
  const v = Merge.mergeVault(B && part(B, b), part(M, m), part(T, t));
  for (const [id, doc] of Object.entries(v.pages as Json)) pages[id] = JSON.stringify(doc);
  const run = v.run as { v: unknown; at: number };
  const order = [...new Set([...M.order, ...T.order, ...Object.keys(pages)])].filter((id) => pages[id]);
  // Each side deleted what the other had left: one empty page, never none (a state with no pages reads as a first visit).
  if (!order.length) { const d = emptyPage(); pages[d.id] = JSON.stringify(d); order.push(d.id); }
  const state = {
    ...Merge.mergeMap(B?.state, M.state, T.state),
    settings: v.settings, wins: v.wins, pomoStreak: v.pomoStreak, run: run.v,
    // Each tab stays on its own page, while there is one.
    current: [M.state.current, T.state.current].find((id) => pages[id as string]) ?? order[0],
  };
  return { pages, rest: JSON.stringify({ state, order, runAt: run.at } satisfies Rest) };
}
const emptyPage = (): Doc => ({ id: Math.random().toString(36).slice(2, 10), kind: "plan", name: "Today", text: "", progress: {}, took: {}, folded: {}, zoom: null, created: Date.now(), dir: "", file: null, meta: [] });
function keepPlace(theirs: Pack, mine: Pack): Pack {
  const T = restOf(theirs), at = restOf(mine).state.current as string;
  if (T.state.current === at || !theirs.pages[at]) return theirs;
  return { pages: theirs.pages, rest: JSON.stringify({ ...T, state: { ...T.state, current: at } }) };
}

/** Only what differs between two packs, small enough to write in the moment a tab is being closed. */
export interface Unsaved { rev: number; base: Pack; mine: Pack }
export function unsaved(rev: number, base: Pack, mine: Pack): Unsaved {
  const differs = (id: string) => base.pages[id] !== mine.pages[id];
  const only = (p: Pack): Pack => ({ rest: p.rest, pages: Object.fromEntries(Object.entries(p.pages).filter(([id]) => differs(id))) });
  return { rev, base: only(base), mine: only(mine) };
}
/** Put back what a closed tab didn't get to save. Pages it doesn't mention hadn't changed there. */
export function restore(u: Unsaved, stored: Pack): Pack {
  const rest: Record<string, string> = {};
  for (const [id, s] of Object.entries(stored.pages)) if (!(id in u.base.pages) && !(id in u.mine.pages)) rest[id] = s;
  const fill = (p: Pack): Pack => ({ rest: p.rest, pages: { ...rest, ...p.pages } });
  return mergePacks(fill(u.base), fill(u.mine), stored);
}
