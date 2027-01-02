// The shapes everything agrees on. The state shapes are the shipped app's (docs/ARCHITECTURE.md "State", v4): they sync
// with Macs already out there, so never rename, retype or drop a field here. Unknown fields must survive a round trip.

export type Kind = "plan" | "project";
export type Unit = "m" | "h" | "p";
export type LineKey = string;

export interface Took { mins: number; planned: number; [more: string]: unknown }
export interface Doc {
  id: string; kind: Kind; name: string; text: string;
  progress: Record<LineKey, number>;
  took: Record<LineKey, Took>;
  folded: Record<LineKey, boolean>;
  zoom: LineKey | null;
  created: number | null; updated?: number;
  /** The folder it's in ("Clients/Northwind"); '' at the top level. */
  dir: string;
  file: string | null; meta: string[];
}
export interface StarterTag { name: string; hint: string; color: string }
/** `kept`: when it was last chosen to stay at the top. */
export interface PlanList { name: string; id?: string; kept?: number }
export interface Settings {
  pomo: number; short: number; long: number; longEvery: number; autoBreak: boolean;
  sound: "bowl" | "kalimba" | "glass" | "tide" | "off"; ambience: "off" | "brown" | "rain" | "waves"; volume: number; warn: boolean;
  font: string; edWeight: number; alloRound: number; caret: string; theme: "dark" | "light" | "system"; edSpacing: string; edTrack: number;
  focusMode: boolean; focusStart: "last" | "on" | "off"; hideDone: boolean; sideHidden: boolean; guide: boolean;
  startNext: "ask" | "away" | "auto"; earlyFinish: "won" | "roll";
  planFor: PlanList[]; tags: StarterTag[]; tagStarters: boolean;
  /** What a day holds, in pomodoros; the weekdays off (0 is Sunday); days that hold more or less ({"2027-01-15": 3}); how Ahead opens. */
  dayRoom: number; daysOff: number[]; roomOn: Record<string, number>; aheadView: "days" | "week" | "runway";
  [more: string]: unknown;
}
export interface PomoSeg { mins: number; isBreak: boolean; long?: boolean; lead?: boolean }
export interface PlanItem {
  key: LineKey; title: string; note: string; mins: number; isBreak: boolean; line: number;
  path?: string[]; ends?: string[]; count?: number | null; focus?: number; segs?: PomoSeg[]; lead?: number; [more: string]: unknown;
}
/** The running timer. Its full field list is in web/app.js; the engine owns it, the UI reads it through `RunView`. */
export interface Run {
  docId: string; kind: Kind; phase: "running" | "paused" | "ready" | "done";
  segStart: number; pausedAt: number | null; extra: number; startedAt: number; scope?: LineKey | null;
  items?: PlanItem[]; index?: number; curKey?: LineKey; finishedAt?: number;
  isBreak?: boolean; long?: boolean; taskKey?: LineKey | null; lastKey?: LineKey | null; title?: string; note?: string;
  [more: string]: unknown;
}
export interface AppState {
  v: number; current: string; docs: Doc[]; settings: Settings; pomoStreak: number; run: Run | null;
  wins: { day: string; n: number }; onDisk: boolean; folder: string | null; unsynced: string[];
  /** Every folder in order, empty ones too; null until there has been one. `unmade`: not on disk yet (Mac app). */
  folders: string[] | null; unmade: string[]; [more: string]: unknown;
}

// ─── Parsing ───
export interface Line {
  type: "task" | "group" | "note" | "q" | "comment" | "blank" | "code" | (string & {});
  line: number; raw: string; ind: number; parent: number; end: number; depth: number; kids: number;
  key: LineKey; name: string; title: string; note?: string; path: string[]; tags: string[];
  /** ✓ on this line itself / on it or a parent. */
  own: boolean; done: boolean;
  isBreak?: boolean; mins?: number; focus?: number; unit?: Unit; count?: number | null; budget?: number; q?: string;
  [more: string]: unknown;
}
/** A coloured stretch of a page line: [from, to) in the raw text. `cls` is the shipped app's classes ("hl-task", "md-tok md-b"); tokens can nest, outer first. */
export interface Token { from: number; to: number; cls: string; href?: string; tag?: string; wiki?: string; mention?: string }

// ─── What a line answers (the right-hand column) ───
export type Tone = "time" | "dur" | "over" | "early" | "ok" | "due" | "wait" | "muted" | "question" | "hint";
export type RowPart =
  | { k: "text"; text: string; tone: Tone; rest?: boolean; title?: string }
  | { k: "dots"; dots: ("on" | "off" | "over" | "under" | "cur")[]; /** set: tapping dot i logs or unlogs; `add` plans one more */ key?: LineKey; add?: boolean; title?: string }
  | { k: "bar"; frac: number }
  /** The live countdown. The UI ticks it from `core.clock()`; everything else here only changes when the run does. */
  | { k: "clock"; prefix?: string; suffix?: string; rest?: boolean; title?: string }
  /** The running block's controls. Pointer: slide out on hover or caret. Touch: see docs/WEBAPP.md "Phone". */
  | { k: "controls"; paused: boolean; lastMinute: boolean; actions: ActionPart[] }
  | { k: "ask"; key: LineKey; open: boolean; /** "done?", or "time's up" while the timer asks */ label: string; title?: string; actions: ActionPart[] }
  /** Where a project step is planned ("today 9:00"): goes to that plan's line. */
  | { k: "goto"; docId: string; line: number; text: string; title?: string }
  /** While steps are being laid out: the day on offer for this one. */
  | { k: "laid"; text: string }
  /** What a deadline says ("fits", "2p over"). `lay`: the UI offers "Lay it out" for this line. */
  | { k: "verdict"; text: string; tone: "" | "ok" | "warn"; lay?: { docId: string; line: number } }
  | ActionPart;
export interface ActionPart { k: "action"; cmd: Command; label: string; icon?: "play" | "pause" | "skip" | "restart" | "check"; primary?: boolean; rest?: boolean; title?: string }
export interface Row { parts: RowPart[]; cls: string; band?: "" | "now" | "now b" | "held" | "held b" | "ask" }

/** Everything a button, a key or a gesture can ask for. One door in: `core.dispatch(cmd)`. */
export type Command =
  // timer
  | { do: "start"; docId: string; line?: number | null } // line: where the caret is ("Starting where you are")
  | { do: "startStep"; docId: string; key: LineKey }
  | { do: "toggle" } | { do: "skip" } | { do: "restartBlock" } | { do: "add5" } | { do: "end" } | { do: "done" }
  | { do: "restartPlan"; docId: string } | { do: "resetPlan"; docId: string }
  | { do: "break" } | { do: "skipBreak" } | { do: "wonNext" } | { do: "wonBreak" } | { do: "breather" }
  | { do: "answer"; docId: string; key: LineKey; with: "done" | "more" | "later" }
  | { do: "focusMode"; on?: boolean }
  // page
  | { do: "text"; docId: string; text: string } // the editor's one way to change a page
  | { do: "logPomodoro"; docId: string; key: LineKey; index: number }
  | { do: "planOneMore"; docId: string; key: LineKey }
  | { do: "check"; docId: string; lines: number[] }
  | { do: "split"; docId: string; line: number; atEnd?: boolean } // result: { line } to put the caret on
  | { do: "move"; docId: string; line: number; dir: -1 | 1 }
  | { do: "drop"; docId: string; lines: number[]; at: number; depth: number }
  | { do: "planFor"; docId: string; line: number; list: number } // list -1 takes a step off the list it's on
  | { do: "fold"; docId: string; key: LineKey; on?: boolean }
  | { do: "zoom"; docId: string; key: LineKey | null }
  | { do: "hideDone"; on?: boolean }
  | { do: "reveal"; docId: string; line: number } // make a line visible: out of a zoom that hides it, its folded parents open
  // pages
  | { do: "select"; docId: string } | { do: "newDoc"; kind: Kind; name?: string; text?: string; /** the folder it goes in */ dir?: string; /** folders to make on the way there, from the top level */ make?: string[] }
  | { do: "rename"; docId: string; name: string } | { do: "delete"; docId: string } | { do: "undelete" }
  // the sidebar. Rows are named by id: a page's own, or "f/" and a folder's path. Every move, rename and delete here can be undone by `sideUndo`.
  | { do: "newFolder"; dir?: string; name?: string } // result: its path in `folder`
  | { do: "place"; rows: string[]; dir: string; /** the row it lands under; null: first; left out: last */ after?: string | null } // result: where they are now in `rows`
  | { do: "renameFolder"; path: string; name: string }
  | { do: "removeRows"; rows: string[]; /** the page to go to if yours goes too */ next?: string }
  | { do: "sideUndo" } // `note` when it couldn't
  | { do: "planNext"; docs: string[]; list: number } // each project's first open step that isn't on a list; `sideUndo` takes it back
  | { do: "planStep"; docId: string; line: number; list: number } // as `planFor`, and `sideUndo` takes it back
  | { do: "listPlan"; docId: string; at?: number; kept?: number } // on the lists without touching it: a new plan, or one put back where it was
  | { do: "keepPlan"; docId: string; on: boolean } // a plan at the top of the sidebar, or among the others
  | { do: "pins"; docs: string[] } | { do: "aside"; path: string; on: boolean }
  | { do: "shut"; paths: string[]; on: boolean } // fold folders, on this device only
  | { do: "set"; settings: Partial<Settings> }
  // dates (docs/PRODUCT.md "Dates"): new words or details for several pages at once; and repeating lines whose day has come
  | { do: "pages"; edits: { docId: string; text: string; meta?: string[] }[] } | { do: "comeRound"; pages: { docId: string; text: string; keys: LineKey[] }[] };
export interface CommandResult { ok: boolean; /** say this to the person */ note?: string; docId?: string; line?: number; folder?: string; rows?: string[]; /** ask again to confirm (e.g. switching a running timer) */ confirm?: boolean }

// ─── The run, for a card, a pill, a title or a notification ───
export interface RunView {
  docId: string; docName: string; phase: Run["phase"]; held: boolean; paused: boolean; isBreak: boolean; won: boolean; lastMinute: boolean;
  eyebrow: string; title: string; path: string[]; note: string; /** page line it's on, or -1 */ line: number;
  until: string; frac: number; remainingMs: number;
  primary: ActionPart | null; secondary: ActionPart[]; next: string;
  summary?: string; toast?: { text: string; action?: ActionPart; until: number } | null;
}
/** "Done?", asked by the timer about one line. It belongs to the run, but it's about a line the run has already left (the next block or a break may be on, or the plan over), so it isn't part of the run view. */
export interface Ask { docId: string; line: number; key: LineKey; title: string; label: string; question: string; actions: ActionPart[] }
export type Cue = "focus" | "break" | "done" | "warn" | "win" | "held";
export interface TimelineEntry { startAt: number; endAt: number; title: string; isBreak: boolean; cue: string; fx?: string | null; nTitle: string; nBody: string; /** the next block waits if you're away when this ends */ holdAway?: boolean }

export interface PageSummary { docId: string; name: string; kind: Kind; sub: string; frac: number; running: boolean; done: boolean; canStart: boolean; startLabel: string; headline: string; doneBy: string }
/** A row of the sidebar: a page (`doc`) or a folder (`path`). `dir` is the folder it's in. */
export interface SideNode { id: string; path?: string; doc?: Doc; dir: string; name: string }
/** What a row says at its end: a plan's minutes, or pomodoros left (a folder's are its projects', without what's set aside). */
export interface SideFacts { mins: number; left: number; projects: number; done: boolean; frac: number; live: boolean; aside: boolean }
export interface SideView {
  node(id: string): SideNode | null;
  children(dir: string): SideNode[];
  isShut(path: string): boolean;
  /** The projects pinned on top, in order. A plan has a place of its own. */
  pins(): string[];
  /** The plans at the top, in the order of the lists, and the others: finished with, or on no list. */
  plans(): { top: Doc[]; rest: Doc[] };
  /** Nothing open on it and untouched for a week. Never Someday. */
  rests(doc: Doc): boolean;
  asides(): string[];
  /** For one drawing: what each page adds up to is worked out once. */
  facts(): (n: SideNode) => SideFacts;
  /** Everything the map shows, for one drawing. `root`: a folder on its own. */
  map(root?: string): MapView;
}
/** A project on the map. `list`: the first list it's on. `bar`: how much is left, beside the most there is; `planned`: how much of that is on the first list (both out of 100). */
export interface MapProject { list: string; touched: string; /** gone quiet */ old: boolean; /** something in it has a size */ sized: boolean; bar: number; planned: number; steps: { line: number; title: string; path: string; list: string; left: string }[] }
/** One of the lists. `step`: the project step a line is there for. */
export interface MapDay { name: string; docId?: string; mins: number; /** when the first list would be done */ doneBy: string; rows: { line: number; title: string; from: string; mins: number; isBreak: boolean; live: boolean; step?: { docId: string; line: number } }[] }
/** `left` and `planned` are pomodoros, `focus` minutes, without what's set aside; `only`: the projects with nothing planned, or gone quiet. */
export interface MapView { left: number; focus: number; open: number; planned: number; projects: Map<string, MapProject>; days: MapDay[]; only(show: "free" | "quiet"): Set<string> }
export interface Hit { docId: string; line: number; ranges: [number, number][] }

/** What the outside world gives the core. No DOM, no storage, no timers inside core. */
export interface CoreHost {
  now(): number;
  /** Mark of the last input anywhere on the page (for "Waits if I'm away"). */
  lastActive?(): number;
  /** Another of your devices is the one in use: it rings and decides, this one follows. */
  quiet?(): boolean;
  uid?(): string;
  locale?: string; timeZone?: string;
  /** 1/2 is the 1st of February. Left out: yes. */
  dayFirst?(): boolean;
  cue?(cue: Cue, manual: boolean): void;
  /** A step was finished early or a branch/project/plan ended: the UI celebrates. */
  celebrate?(what: { kind: "step" | "branch" | "project" | "plan"; docId: string; key?: LineKey; title?: string; nth?: number }): void;
}

export interface Core {
  readonly state: AppState;
  /** Bumped on every change; `subscribe` fires after each. Snapshots for React: read through selectors keyed on `version`. */
  readonly version: number;
  subscribe(fn: (why: "local" | "sync" | "tick") => void): () => void;
  dispatch(cmd: Command): CommandResult;
  /** Move past every block whose time is up (safe after hours asleep). The app calls it on a timer, on focus and before reading `run()`. */
  tick(): void;
  /** Swap in state from storage, another tab or sync. The caret is the editor's business (it follows lines itself). Progress isn't moved to reworded lines; where it should be (a live link's text), dispatch `text` inside `change`. */
  replace(change: (s: AppState) => void, why?: "sync"): void;

  doc(id: string): Doc | null;
  lines(doc: Doc): Line[];
  tokens(raw: string, kind: Kind, line?: Line): Token[];
  rows(doc: Doc): (Row | undefined)[];
  /** Page lines hidden by folds, zoom, hide done or a search, and the zoomed branch's range. `dim`: shown, but faded back: a tag filter's other lines, or the whole page when a search finds nothing on it. */
  view(doc: Doc, opts?: { search?: string; tag?: string }): { from: number; to: number; root: number | null; hidden: boolean[]; dim: boolean[] };
  /** Classes for each page line's text: "ln-done", "ln-now" (with " b" on a break), "ln-quiet" (dimmed by focus mode). */
  marks(doc: Doc): string[];
  /** The plan page of one of the lists in Settings; null until it has one. */
  listDoc(list: PlanList): Doc | null;
  /** Every project step with an open line on one of the lists, by page id, \0 and the step's key: which list (`i`), and that line. */
  planned(): Map<string, { i: number; plan: Doc; line: Line }>;
  /** What "Plan for" offers for a line. */
  lists(docId: string, line: number): { list: number; name: string; on: boolean }[];
  /** The line open on a page (its key), once the page's words are `text`: the same line renamed, or null if it's gone. */
  zoomAfter(doc: Doc, text: string): LineKey | null;
  /** One line and what's under it as a page of its own, with nothing else from the page: what sharing a line sends. */
  branchPage(doc: Pick<Doc, "kind" | "text">, line: number): { kind: Kind; name: string; text: string } | null;
  zoomTitle(doc: Doc): { title: string; summary: string; crumbs: { title: string; key: LineKey | null }[] } | null;
  summary(doc: Doc): PageSummary;
  side: SideView;
  run(): RunView | null;
  /** what the timer is asking about right now, for when its line is off screen or on another page */
  ask(): Ask | null;
  clock(): { text: string; remainingMs: number; frac: number } | null;
  timeline(): TimelineEntry[];

  tags(): { tag: string; count: number; color: string | null; hint?: string }[];
  tagged(tag: string): { docId: string; lines: number[] }[];
  suggest(raw: string, pos: number, docId: string, line?: number): { from: number; to: number; items: { insert: string; label: string; hint?: string; color?: string }[] } | null;
  resolve(link: string, from: Doc): { docId: string; line: number | null } | { url: string } | null;
  backlinks(doc: Doc): { docId: string; line: number }[];
  find(q: string, docId?: string): Hit[];
  /** What each day holds, what's due and whether it fits. Call `index()` before reading from it. */
  readonly dates: import("./dates").Engine;
  /** A page as it counts while a date is being typed in it (without those words); null when there's none. */
  draftDates(doc: Doc | null): void;
  /** The first list, Today; null until it has a page. */
  todayPlan(): Doc | null;
  /** Today's page without what's checked off and the steps whose own day brings them back; null when there's nothing to clear. */
  freshText(doc: Doc): string | null;

  toMarkdown(doc: Doc): string;
  fromMarkdown(md: string, fileName: string): Partial<Doc>;
}
