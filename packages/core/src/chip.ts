// What a date on a line says now, as a chip: "tomorrow", "since Mon", and whether it's late or won't fit.
import { Days, type Engine } from "./dates";
import { readDates } from "./text";

export type DateKind = "when" | "by" | "time" | "every";
export interface Chip { k: DateKind; label: string; /** the shipped classes: "hl-date by warn" */ cls: string; title: string }
/** `text`: the date as it's written ("!by 2027-01-15"). The engine has read the pages by now. */
export function chipOf(E: Engine, docId: string, line: number, text: string): Chip {
  const d = readDates(text), k = Object.keys(d)[0] as DateKind, x = E.at(docId, line), on = x && x[k] != null ? E.look(x, k) : null;
  if (!on) return { k, label: k === "every" ? `↻ ${d.every}` : Days.label(k, { ...d, done: true }, Days.day(new Date().toLocaleDateString("en-CA"))), cls: k === "by" ? "hl-date by" : "hl-date", title: "" };
  return { k, label: on.label, cls: `hl-date${on.by ? " by" : ""}${on.tone ? ` ${on.tone}` : ""}`, title: `${on.title}${k === "by" ? `. ${E.verdict(x!).text}` : ""}` };
}
