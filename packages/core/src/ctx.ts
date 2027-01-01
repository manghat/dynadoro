// What every part of the core shares. Each file adds its functions to one context, in the order index.ts lists them,
// so a part can only use the parts before it.
import type { Engine } from "./dates";
import type { AppState, CoreHost, Cue, Doc, Kind, Line, LineKey, PomoSeg, Run, Took } from "./types";

export interface Base {
  S: AppState;
  /** `S.run`, with every field the engine keeps on it. */
  run: LiveRun | null;
  host: CoreHost;
  now(): number;
  /** Today where the person is, as dates are written: '2027-01-15'. */
  today(): string;
  uid(): string;
  /** Something changed: bump the version and tell whoever is watching. */
  commit(why?: "local" | "sync" | "tick"): void;
  cue(cue: Cue, manual: boolean): void;
  /** The page the timer is on changed. With `doc`, it's the edit itself, done; without, a linked page changed it. */
  /** What each day holds, what is due and whether it fits (dates.ts). */
  dates: Engine;
  runEdited(doc?: Doc): void;
}

/** A line as the parser fills it in: the contract's, plus what only the core needs. */
export interface PLine extends Line {
  /** Code blocks: the line's part in it, the line that opens it, its language, marks and the code beside them. */
  fence?: "open" | "body" | "close"; at?: number; lang?: string; one?: boolean; marks?: number; code?: string;
  heading?: number;
  /** Dates at the end of the line: the day to do it, the day it's due, a time, how it repeats. Not part of its name. */
  dates?: import("./text").Dates;
  /** Has a step somewhere under it. */
  branch?: boolean;
  /** A project parent's own number is in minutes. */
  bmins?: boolean;
  /** A parent's own number, against what its steps add up to (tokens). Set by `lines(doc)`. */
  est?: "est" | "over";
}
/** A runnable step. */
export interface Task extends PLine { mins: number; focus: number; isBreak: boolean; note: string }

/** A block of a running plan. `lead`: minutes of the break before it. `n0`: pomodoros in the run before it. */
export interface Item {
  key: LineKey; title: string; note: string; mins: number; isBreak: boolean; line: number;
  path: string[]; ends: string[]; count?: number | null; focus: number; segs?: PomoSeg[]; lead: number; n0?: number;
}
export interface Pin { key: LineKey; index: number; n: number; lead: boolean }
export interface LogEntry { key: LineKey; mins: number; planned: number; breaks?: number }
export interface Won { kind: "won" | "breather"; title: string; key?: LineKey; ms: number; mins: number; nth?: number; next?: LineKey | null }
export interface Toast { kind: "roll"; title: string; next?: string; mins: number; ms: number; until: number }
export interface Ask { key: LineKey; title?: string; count?: number; stage: "q" | "more" }
/** Every field the engine keeps on `state.run`. It syncs with Macs: never rename or drop one. */
export interface LiveRun {
  docId: string; kind: Kind; phase: Run["phase"]; segStart: number; pausedAt: number | null; extra: number; startedAt: number; finishedAt?: number | null; scope?: LineKey | null;
  isBreak?: boolean; long?: boolean; title?: string; note?: string;
  // Plan
  items: Item[]; index: number; curKey: LineKey | null; from?: { key: LineKey; skip: LineKey[] } | null; log?: LogEntry[]; more?: LineKey | null;
  // Which part of a pomodoro block it's on, and what the earlier parts took
  sub?: number; subKey?: LineKey | null; subSpent?: number; subBreaks?: number; subLead?: number;
  // Project
  taskKey?: LineKey | null; lastKey?: LineKey | null; mins?: number | null; rest?: boolean; pending?: boolean; branchDone?: string | null; chore?: boolean | "rest" | "pomo";
  bonus?: boolean; bonusFrom?: number; wonBranch?: string | null;
  // Both
  held?: { at: number; away: boolean } | null; won?: Won | null; toast?: Toast | null; ask?: Ask | null;
}

/** What a parent adds up to; see rollup.ts for every field. */
export interface RollNode {
  size: number; kids: number; budget: number; gap: number; over: number; gaps: number; counted: number; logged: number; mins: number; open: number; steps: number; openSteps: number; first: number;
  msize: number; mkids: number; mcounted: number; mgaps: number; u: "" | "m" | "p"; rests: number;
  f: number; fk: number; fb: number; fc: number; fl: number; fgap: number; fover: number; fgaps: number;
}
export type Range = [from: number, to: number, root?: number];
export type { Doc, Took };
