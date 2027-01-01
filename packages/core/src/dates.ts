// Dates: what each day holds, what's due and whether it fits. The rules are the shipped ones, loaded from web/dates/ as
// they are (the way packages/sync loads sync), so the Mac app and the web can't disagree. Don't copy that code; wrap it.
// @ts-ignore: plain script, typed below
import * as file from "../../../web/dates/core.js";
import type { Doc, Line, LineKey, Settings } from "./types";
import type { Dates } from "./text";

/** A day is a whole number: days since 1970. */
export type Day = number;
/** A date as typed in the picker. `open`: so far so good, carry on typing. */
export interface Typed { kind: "when" | "by"; d?: Day | null; time?: string | null; every?: string; soon?: boolean; clear?: boolean; open?: boolean; timeOnly?: boolean }
/** A step, a parent or a dated line, or (`whole`) a project that can be due as a whole. */
export interface Dated { id: string; doc: Doc; line: number; key?: LineKey; name: string; size: number; when: Day | null; by: Day | null; time?: string | null; every?: string | null; again?: boolean; whole?: boolean; done: boolean; parent: Dated | null; kids: Dated[] }
export interface Look { k: string; by: boolean; tone: "" | "today" | "past" | "warn"; label: string; title: string }
export interface DaysHost {
  today(): Day; pomo(): number; settings(): Settings; pages(): { doc: Doc; lines(): Line[] }[]; todayPlan(): Doc | null;
  planned(): Map<string, { i: number; plan: Doc; line: Line }>; linked(plan: Doc, line: Line): unknown; due(doc: Doc): string | null;
  cutDates(s: string): [string, string]; readDates(tail: string): Dates; writeDates(d: Dates): string; withDue(meta: string[], day: string | null): string[]; dayFirst?(): boolean;
  /** In a folder set aside: its dates show, but it asks for no room. */
  aside?(doc: Doc): boolean; /** True: nothing has changed since the last look. */ fresh?(): boolean;
}
export interface Engine {
  index(): void; X(id: string): Dated | undefined; at(docId: string, line: number): Dated | null; readonly T: Day;
  /** What the words after a `!` mean. */
  read(q: string): Typed | null;
  look(x: Dated, k: "when" | "by" | "time" | "every"): Look; answer(q: string, doc: Doc, line: number): string | null;
  verdict(x: Dated): { tone: "" | "ok" | "warn"; text: string; lay: boolean };
  leaves(x: Dated): Dated[]; arrivals(): { x: Dated; why: string }[]; left(x: Dated): number; load(d: Day): number; cap(d: Day): number; free(d: Day): number; soon(size: number): Day; whenOf(x: Dated): Day | null;
  rewrite(changes: { id: string; set: { when?: Day | null; by?: Day | null; time?: string | null; every?: string | null } }[]): { doc: Doc; text: string; meta: string[] }[];
  /** The days on offer while something is being laid out (web/dates/ui.js). */
  plan: { map: Map<string, Day> } | null; name(d: Day): string; typed(d: Day): string; isDone(x: Dated): boolean;
  comeRound(): { doc: Doc; text: string; keys: LineKey[] }[];
  [more: string]: unknown;
}
export interface DaysApi {
  make(host: DaysHost): Engine; readDate(q: string, today: Day, dayFirst?: boolean): Typed | null; nextEvery(every: string, from: Day): Day;
  /** A repeating line's dates once it's checked off or unchecked; null when nothing changes. */
  turn(ds: Dates | undefined, done: boolean, today: Day): Dates | null;
  iso(d: Day): string; day(iso: string): Day; dayName(d: Day, today: Day): string; dayFull(d: Day): string; ampm(time: string): string; DOW: string[]; DOWL: string[]; P(n: number): string;
  label(k: string, x: Dates & { done?: boolean }, today: Day): string;
}
// The file exports through `module.exports` where there is one (bundlers, tests) and a global where there isn't.
const api = (file as { default?: DaysApi }).default ?? (globalThis as unknown as { DynaDates?: DaysApi }).DynaDates;
if (!api) throw new Error("DynaDates didn't load");
export const Days: DaysApi = api;
