// Things to try: which of them someone new has done (docs/WEBAPP.md "Things to try"). Kept in this browser only, and only
// a first visit with nothing saved makes it: without one there is never a list. It isn't a setting, because settings go to
// the account, and every device that joined would pass for someone new. The Mac app's is `S.tryDay` in web/app.js.
import type { Core } from "@dynadoro/core";

export type TryItem = "write" | "start" | "done" | "turn" | "left";
export interface Tried { readonly did: readonly string[]; readonly away: boolean }
const KEY = "dynadoro.try", PAUSE = 1200;
const finger = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** A finger has a swipe of its own to learn. */
export const itemsFor = (touch: boolean): TryItem[] => (touch ? ["write", "start", "done", "turn", "left"] : ["write", "start", "done", "turn"]);

function read(): Tried | null {
  try { const t = JSON.parse(localStorage.getItem(KEY) ?? "null"); return t && Array.isArray(t.did) ? { did: t.did.filter((x: unknown) => typeof x === "string"), away: !!t.away } : null; } catch { return null; }
}
let now = read();
const subs = new Set<() => void>(), tell = () => subs.forEach((f) => f());
function keep(t: Tried | null) {
  try { if (t) localStorage.setItem(KEY, JSON.stringify(t)); else localStorage.removeItem(KEY); now = t; } catch { now = null; }
  tell();
}
const left = (t: Tried) => itemsFor(finger()).some((k) => !t.did.includes(k));
// Finished: the last tick was seen, so the list isn't there the next time.
if (now && !now.away && !left(now)) keep({ ...now, away: true });
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) { now = read(); tell(); } });

export const tried = {
  get: () => now,
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  /** A first visit, with nothing saved from before. */
  begin() { keep({ did: [], away: false }); },
  /** They have pages somewhere already. */
  never() { if (now) keep(null); },
  tick(k: TryItem) { if (now && !now.did.includes(k)) keep({ ...now, did: [...now.did, k] }); },
  putAway() { if (now) keep({ ...now, away: true }); },
  bring() { if (now) keep({ did: left(now) ? now.did : [], away: false }); },
};

/** Hears what was done from what changed, however it was done. Only what happens here counts, not what sync brings. The
 *  drag and the swipes are told by the editor, which is the only one that knows. */
export function watchTried(core: Core): () => void {
  if (!now) return () => {};
  const timed = (id: string) => { const d = core.doc(id); return d ? core.lines(d).filter((l) => l.type === "task").map((l) => l.name) : []; };
  // A line with a length is theirs: a new one, or a sample written over. A changed number isn't.
  const wrote = (names: string[], before: string[]) => names.length > before.length || names.some((n) => !before.includes(n));
  const all = () => new Map(core.state.docs.map((d) => [d.id, { text: d.text, names: timed(d.id) }]));
  let was = all(), run = core.state.run?.startedAt, wins = { ...core.state.wins }, pause: ReturnType<typeof setTimeout> | undefined;
  const off = core.subscribe((why) => {
    if (why === "tick" || !now) return;
    const s = core.state, d = core.doc(s.current), mine = why === "local";
    if (mine && s.run && s.run.startedAt !== run) tried.tick("start");
    if (mine && !finger() && s.wins.n > (s.wins.day === wins.day ? wins.n : 0)) tried.tick("done");
    run = s.run?.startedAt; wins = { ...s.wins };
    if (now.did.includes("write")) return;
    if (!mine) { if (!pause) was = all(); return; }
    if (!d) return;
    const w = was.get(d.id); if (!w) { was.set(d.id, { text: d.text, names: timed(d.id) }); return; }
    if (d.text === w.text) return;
    w.text = d.text; clearTimeout(pause);
    pause = setTimeout(() => { pause = undefined; if (wrote(timed(d.id), w.names)) tried.tick("write"); was = all(); }, PAUSE);
  });
  return () => { off(); clearTimeout(pause); };
}
