// The saved state: a first visit's, and older shapes brought up to today's, exactly as the shipped app does it.
import type { AppState, Doc, Kind, PlanItem, PlanList, Run, Settings } from "./types";
import { tidyFolders } from "./folders";
import { KEY_SEP, keyPart } from "./text";

// The Mac app keeps a few settings a browser has no use for (barStyle, popStyle …). They sync, so they're here too.
export const DEFAULT_SETTINGS: Settings = {
  pomo: 25, short: 5, long: 15, longEvery: 4, autoBreak: true,
  sound: "bowl", ambience: "off", volume: 70, warn: true,
  barStyle: "clock", barTitle: false, guide: false, autoUpdate: true,
  font: "mono", edWeight: 400, alloRound: 50, zoom: 1, caret: "block",
  theme: "dark", edSpacing: "regular", edTrack: 0,
  popStyle: "glass",
  sideHidden: false, focusMode: false, hideDone: false, focusStart: "last", startNext: "ask",
  planFor: [{ name: "Today" }, { name: "Someday" }], dayRoom: 5, daysOff: [0, 6], roomOn: {}, aheadView: "runway",
  tags: [
    { name: "essential", hint: "Must happen, even if the day goes sideways", color: "rose" },
    { name: "quick", hint: "Under a pomodoro. Good for low-energy moments", color: "lime" },
    { name: "deep", hint: "Needs a long, unbroken block. Give it your best hours", color: "indigo" },
    { name: "waiting", hint: "Stuck on someone else. Out of your head until they reply", color: "sand" },
    { name: "someday", hint: "Not now, not forgotten", color: "stone" },
  ],
  tagStarters: true, earlyFinish: "won",
};
const defaults = (): Settings => structuredClone(DEFAULT_SETTINGS);

const SAMPLE_PLAN = `Work on proposal - 20
  start from last quarter's outline
break (call mom) - 5
Create a new pitch - 30
break (lunch) - 40

? finish
`;
const SAMPLE_PROJECT = `Competitive research - 3
  pricing pages, app store reviews
One page pitch - 2
MVP scoping - 4
Build - 5
Marketing and planning - 3

? left
`;

/** A shipped sample nobody has touched: it stays behind when a device joins an account. */
export const isSample = (d: Doc): boolean => !Object.keys(d.progress || {}).length && ((d.name === "Today" && d.text === SAMPLE_PLAN) || (d.name === "Launch" && d.text === SAMPLE_PROJECT));

/** Where new ids and times come from. */
export interface Source { now(): number; uid(): string }
export const blankDoc = (src: Source, kind: Kind, name = "", text = ""): Doc =>
  ({ id: src.uid(), kind, name, text, progress: {}, took: {}, folded: {}, zoom: null, created: src.now(), dir: "", file: null, meta: [] });

function fresh(src: Source): AppState {
  const a = blankDoc(src, "plan", "Today", SAMPLE_PLAN), b = blankDoc(src, "project", "Launch", SAMPLE_PROJECT);
  return { v: 4, current: a.id, docs: [a, b], settings: { ...defaults(), planForDates: true }, pomoStreak: 0, run: null, onDisk: false, folder: null, folders: null, unmade: [], unsynced: [], wins: { day: "", n: 0 } };
}

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object";

/** Changes `saved` in place when it's v2 or later (fields it doesn't know stay), and returns it. */
export function migrateFrom(saved: unknown, src: Source): AppState {
  if (!isObj(saved)) return fresh(src);
  // Anything with a docs list is v2 or later. A newer shape (written by a later build) is kept as is
  // rather than read as v1, which would replace the pages with samples.
  if (!Array.isArray(saved.docs)) return fromV1(saved, src);
  const s = saved as AppState;
  if (!(s.v > 4)) s.v = 4;
  s.settings = { ...defaults(), ...s.settings };
  // A confirmed start is the default (owner, Dec 2026). Builds before 2.x defaulted to 'away'; move those over once.
  if (!s.settings.startNextSet) { if (s.settings.startNext === "away") s.settings.startNext = "ask"; s.settings.startNextSet = true; }
  // Dates took the Tomorrow list's place (owner, Jan 2027). One with something written on it stays until you take it off.
  if (!s.settings.planForDates) {
    const page = (x: PlanList) => s.docs.find((d) => d && d.kind === "plan" && (x.id ? d.id === x.id : String(d.name || "").trim().toLowerCase() === "tomorrow"));
    if (Array.isArray(s.settings.planFor)) s.settings.planFor = s.settings.planFor.filter((x) => !(x && x.name === "Tomorrow") || !!String(page(x)?.text || "").trim());
    s.settings.planForDates = true;
  }
  s.onDisk = !!s.onDisk; if (typeof s.folder !== "string" || !s.folder) s.folder = null;
  s.unsynced = Array.isArray(s.unsynced) ? s.unsynced.filter((x) => typeof x === "string") : [];
  s.docs = s.docs.filter(isObj) as Doc[];
  s.docs.forEach((d) => {
    d.progress = d.progress || {}; d.took = isObj(d.took) ? d.took : {}; d.text = d.text || ""; d.name = d.name || ""; if (!d.id) d.id = src.uid();
    d.folded = isObj(d.folded) ? d.folded : {}; if (d.zoom === undefined) d.zoom = null;
    if (typeof d.file !== "string" || !d.file) d.file = null;
    if (typeof d.dir !== "string") d.dir = "";
    d.meta = Array.isArray(d.meta) ? d.meta.filter((x) => typeof x === "string") : [];
  });
  // An app from before folders kept the account's among its settings, untouched: they move to the pages here.
  const kept = s.settings.folders; delete s.settings.folders;
  if (!Array.isArray(s.folders)) {
    s.folders = null;
    if (kept) { const f = tidyFolders(kept); s.folders = f.list; s.docs.forEach((d) => { if (f.at[d.id]) d.dir = f.at[d.id]!; }); }
  }
  s.unmade = Array.isArray(s.unmade) ? s.unmade.filter((x) => typeof x === "string") : [];
  if (!s.docs.length) return fresh(src);
  if (!s.docs.some((d) => d.id === s.current)) s.current = s.docs[0]!.id;
  if (s.run && !s.docs.some((d) => d.id === s.run!.docId)) s.run = null;
  if (s.run && s.run.kind === "plan" && !Array.isArray(s.run.items)) s.run.items = [];
  // Steps checked off while running, per calendar day, across pages ("third win today"). Older builds ignore it.
  if (!isObj(s.wins) || typeof s.wins.n !== "number") s.wins = { day: "", n: 0 };
  return s;
}

// v1: one plan + one project
function fromV1(s: Record<string, any>, src: Source): AppState {
  const t = s.texts || {}, old = s.settings || {};
  const plan = blankDoc(src, "plan", "Today", t.plan != null ? t.plan : SAMPLE_PLAN);
  const proj = blankDoc(src, "project", "My project", t.project != null ? t.project : SAMPLE_PROJECT);
  proj.progress = { ...s.progress };
  const settings: Settings = { ...defaults(), planForDates: true };
  for (const k of ["pomo", "short", "long", "longEvery", "autoBreak"]) if (old[k] != null) (settings as Record<string, unknown>)[k] = old[k];
  settings.sound = old.sound === false ? "off" : "bowl";
  const out: AppState = { v: 4, current: s.mode === "project" ? proj.id : plan.id, docs: [plan, proj], settings, pomoStreak: s.pomoStreak || 0, run: null, onDisk: false, folder: null, folders: null, unmade: [], unsynced: [], wins: { day: "", n: 0 } };
  const r = s.run;
  try {
    if (r && Array.isArray(r.segs) && ["running", "paused", "ready"].includes(r.phase)) {
      const seg = r.segs[r.index || 0] || {}, now = src.now();
      const total = r.segTotal || (seg.mins || 0) * 60000;
      const rem = r.phase === "paused" ? r.remaining || 0 : r.phase === "running" ? r.endAt - now : 0;
      const base = { phase: r.phase as Run["phase"], segStart: now - (total - rem), pausedAt: r.phase === "paused" ? now : null, startedAt: r.startedAt || now };
      if (r.kind === "plan" && r.phase !== "ready") {
        const items: PlanItem[] = r.segs.map((x: any, i: number) => ({ key: (x.title + (x.note ? ` (${x.note})` : "")).toLowerCase(), title: x.title, note: x.note || "", mins: x.mins, isBreak: !!x.isBreak, line: i }));
        out.run = { ...base, docId: plan.id, kind: "plan", items, index: r.index || 0, curKey: items[r.index || 0]!.key, extra: total - (seg.mins || 0) * 60000 };
      } else if (r.kind === "project") {
        out.run = { ...base, docId: proj.id, kind: "project", isBreak: !!seg.isBreak, long: !!seg.long, taskKey: seg.isBreak ? null : seg.key, lastKey: r.lastKey || seg.key, title: seg.title, note: seg.note || "", pending: !!r.pending, extra: total - (seg.isBreak ? seg.mins : settings.pomo) * 60000 };
      }
    }
  } catch { out.run = null; }
  return out;
}

// Keys written by builds that kept a separator still waiting for its number ("development -") or `@mentions` ("task @sam").
export const tidyKey = <T>(k: T): T => (typeof k === "string" ? k.split(KEY_SEP).map((x) => keyPart(x)).join(KEY_SEP) as T : k);
export function tidyDocKeys(d: Doc) {
  for (const map of [d.progress, d.folded, d.took] as Record<string, any>[]) {
    if (!map) continue;
    for (const k of Object.keys(map)) {
      const n = tidyKey(k); if (n === k) continue;
      map[n] = typeof map[k] === "number" ? Math.max(map[n] || 0, map[k]) : map[n] || map[k]; delete map[k];
    }
  }
  d.zoom = tidyKey(d.zoom);
}
export function tidyKeys(s: AppState, d: Doc) {
  tidyDocKeys(d);
  const r = s.run; if (!r || r.docId !== d.id) return;
  for (const f of ["taskKey", "lastKey", "curKey", "scope"]) if (r[f]) r[f] = tidyKey(r[f]);
  (r.items || []).forEach((it) => { it.key = tidyKey(it.key); });
}
