// Reading and formatting one line of text. Pure: no state, no clock. Ported from "Helpers", "Parser" and "Units" in web/app.js.
import type { Kind, Unit } from "./types";

export const cap = (s: string) => s ? s[0]!.toUpperCase() + s.slice(1) : s;
export const fmtDur = (m: number) => {
  m = Math.round(m); const h = Math.floor(m / 60), r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
};
export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
};
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const BREAK_RE = /\b(break|rest|lunch|dinner|breakfast|brunch|snack|coffee|tea|walk|nap|stretch|breather|meditat\w*|recharge)\b/i;
export const UNIT = 'hours?|hrs?|h|minutes?|mins?|m|pomodoros?|pomos?|p|🍅|x';
// A task needs a clear separator ("Task - 20", "Task: 20") or an explicit unit ("Task 20m").
// Everything else is a note, so the page can hold notes and links like a notepad.
export const SEP_RE = new RegExp(`^(.*?\\S)(?:\\s+[-–—:|=@]\\s*|\\s*[-–—:|=@]\\s+)(\\d+(?:\\.\\d+)?)\\s*(${UNIT})?\\.?\\s*$`, 'iu');
export const UNIT_RE = new RegExp(`^(.*?\\S)\\s+(\\d+(?:\\.\\d+)?)\\s*(${UNIT})\\.?\\s*$`, 'iu');
export const TAIL_RE = new RegExp(`^(.*?)(\\d+(?:\\.\\d+)?\\s*(?:${UNIT})?\\.?\\s*)$`, 'iu');
export const BULLET_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;
export const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')]+[^\s<>"').,;:!?]/gi;
// `#` then a letter is a tag (#work/clients nests under #work); `#` then anything else (`# later`, `##`) is a comment.
export const isComment = (t: string) => /^(#(?!\p{L})|\/\/)/u.test(t);
export const TAG_RE = /(^|[\s(])#(\p{L}[\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_-]+)*)/gu;
// `@` then a letter (after start-of-line, space or `(`) is a mention; emails (`bob@example.com`) and sizes (`Email @ 20`) are ignored.
export const MENTION_RE = /(^|[\s(])@(\p{L}[\p{L}\p{N}_-]*)/gu;
const MENTION_PAREN_RE = /(^|\s)\(\s*@\p{L}[\p{L}\p{N}_-]*(?:\s+@\p{L}[\p{L}\p{N}_-]*)*\s*\)/gu;
// [[Page]] or [[Page › Line]] links one page to another (docs/PRODUCT.md, "Tags and links"); [label](https://…) links to the web.
export const WIKI_RE = /\[\[([^[\]\n]+?)\]\]/g;
export const MDLINK_RE = /\[([^[\]\n]+)\]\(((?:https?:\/\/|www\.)[^\s)]+)\)/gi;
export const LINK_SEP_RE = /\s*›\s*/;
export const tagsOf = (t: string) => [...t.matchAll(TAG_RE)].map((m) => m[2]!.toLowerCase());
export const mentionsOf = (t: string) => (t.includes('@') ? [...t.matchAll(MENTION_RE)].map((m) => m[2]!.toLowerCase()) : []);
export const stripMentions = (s: string) => (s.includes('@') ? s.replace(MENTION_PAREN_RE, '$1').replace(MENTION_RE, '$1').replace(/\s+/g, ' ').trim() : s);
export const keyPart = (s: string) => { const a = stripMentions(s) || s; return /[-–—:|=@]$/.test(a) ? (a.replace(/\s+[-–—:|=@]+$/, '') || a) : a; };
// A tag covers itself and everything nested under it: #work matches #work/clients.
export const tagHas = (tags: string[] | undefined, tag: string) => !!tags && tags.some((x) => x === tag || x.startsWith(tag + '/'));
// Markdown in the text (docs/PRODUCT.md, "Markdown in the editor"). Emphasis is found in plain text only: never inside
// `code`, a link or a web address, so an address with underscores or stars stays whole.
export const MD_CODE_RE = /(`+)(?!`)(.*?[^`])\1(?!`)/g;
export const MD_EMPH: [RegExp, string, string][] = [
  [/\*\*(?=\S)(.*?\S)\*\*/g, '**', 'md-b'],
  [/(?<![\p{L}\p{N}_])__(?=\S)(.*?\S)__(?![\p{L}\p{N}_])/gu, '__', 'md-b'],
  [/~~(?=\S)(.*?\S)~~/g, '~~', 'md-s'],
  [/(?<![*\\])\*(?=[^\s*])(.*?[^\s*\\])\*(?!\*)/g, '*', 'md-i'],
  [/(?<![\p{L}\p{N}_\\])_(?=[^\s_])(.*?[^\s_])_(?![\p{L}\p{N}_])/gu, '_', 'md-i'],
];
// The places in a line where emphasis can't start: links and web addresses, as [start, end) pairs.
export function linkSpans(s: string): [number, number][] {
  const out: [number, number][] = [];
  for (const re of [WIKI_RE, MDLINK_RE, URL_RE]) for (const m of s.matchAll(re)) {
    const a = m.index, b = a + m[0].length;
    if (!out.some(([x, y]) => a < y && b > x)) out.push([a, b]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
// Plain words with their emphasis markers dropped (titles, breadcrumbs, the timer): **Write** the _copy_ → Write the copy.
export function stripEmph(s: string): string {
  let out = '', i = 0;
  const plain = (t: string) => MD_EMPH.reduce((x, [re]) => x.replace(re, '$1'), t);
  for (const [a, b] of linkSpans(s)) { out += plain(s.slice(i, a)) + s.slice(a, b); i = b; }
  return out + plain(s.slice(i));
}
// How a line reads outside the editor (timer, breadcrumbs): links show their text, not their brackets; no Markdown marks.
export const plainText = (s: string): string => stripEmph(s.replace(MD_CODE_RE, '$2')).replace(WIKI_RE, (_, t: string) => t.split(LINK_SEP_RE).pop()!).replace(MDLINK_RE, '$1');
// A code fence: ``` or ~~~ (three or more), then an optional language. Only a fence that's closed makes a code block,
// so typing ``` never turns the rest of the page into code (and its steps out of the run) on the way.
export const FENCE_RE = /^(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
// The Markdown list marks a line can start with: `- `, `* `, `+ `, `1. `, and a checkbox `- [ ] ` / `- [x] `.
export const MD_BOX_RE = /^[-*+]\s+\[( |x|X)\](?=\s|$)\s*/;
// ``` can also hug the text, as in a pasted prompt: "```Read this … go.```" on one line, or opening and closing on the
// first and last lines of the text. One word after the opening is a language; more than one is the text itself
// (but ```js title="x" and ```js {1,3} are a language and its options).
export const FENCE_ONE_RE = /^(`{3,})(?!`)(.*[^`])\1$/;
export const FENCE_TEXT_RE = /^(`{3,})(?!`)\s*(?!\S+\s+(?:\{|(?:title|file|filename)=))(\S+\s.*)$/;
export const FENCE_END_RE = /^(.*[^`])(`{3,})$/;
export interface Fence { role: "open" | "body" | "close"; at: number; lang?: string; one?: boolean; loose?: boolean; n?: number; text?: string }
// Which lines are in a code block: index → { role: open|body|close, at: the opening line, lang }. A fence closes on a
// line of the same character, at least as long, with nothing after it. `n` is the length of the line's own marks and
// `text` the code beside them, if any; `one` is a whole block on one line; `loose` (on the opening) is a block with
// text beside its marks.
export function codeFences(raws: string[]): Record<number, Fence> {
  const out: Record<number, Fence> = {}, runs = (t: string, n: number) => (t.match(/`+/g) || []).some((x) => x.length >= n);
  for (let i = 0; i < raws.length; i++) {
    const t = raws[i]!.trim(), one = t.match(FENCE_ONE_RE);
    if (one && one[2]!.trim() && !runs(one[2]!, one[1]!.length)) { out[i] = { role: 'open', at: i, lang: '', one: true, loose: true, n: one[1]!.length, text: one[2]!.trim() }; continue; }
    let tx = t.match(FENCE_TEXT_RE); if (tx && runs(tx[2]!, tx[1]!.length)) tx = null;
    const m = tx || t.match(FENCE_RE); if (!m) continue;
    const ch = m[1]![0]!, n = m[1]!.length, close = new RegExp(`^\\${ch}{${n},}$`);
    let j = i + 1, end: RegExpMatchArray | null = null;
    for (; j < raws.length; j++) {
      const c = raws[j]!.trim(); if (close.test(c)) break;
      const e = ch === '`' && c.match(FENCE_END_RE);
      if (e && e[2]!.length >= n && !runs(e[1]!, n)) { end = e; break; }
    }
    if (j >= raws.length) continue; // never closed: not a code block (yet)
    out[i] = { role: 'open', at: i, lang: tx ? '' : m[2] || '', loose: !!(tx || end), n, text: tx ? tx[2] : '' };
    for (let k = i + 1; k < j; k++) out[k] = { role: 'body', at: i };
    out[j] = { role: 'close', at: i, n: end ? end[2]!.length : 0, text: end ? end[1] : '' };
    i = j;
  }
  return out;
}
export const isQuestion = (t: string) => t.startsWith('?');
// A subline (docs/PRODUCT.md, "Sublines"): `//> text`, indented, right under its item or another of its sublines. Anywhere
// else it's the quiet comment it always was, which is also how versions without sublines read it.
export const SUB_RE = /^\/\/>(?: |$)/;
// ─── Dates (docs/PRODUCT.md, "Dates") ───
// A line can end in dates: `!2027-01-15` the day to do it, `!by 2027-01-15` the day it's due, `!14:00` a time, `!every fri`
// how it comes back. They go after the size and aren't part of the line's name, so changing a date never changes its key
// (logged pomodoros, folds and links stay). Anything else after a `!` is just text, and so is a day that doesn't exist.
const EVERY = 'day|weekday|week|month|\\d{1,2} (?:days|weeks|months)|mon|tue|wed|thu|fri|sat|sun|\\d{1,2}(?:st|nd|rd|th)';
export const DATE_TOK = `!(?:(by )?(\\d{4}-\\d\\d-\\d\\d)|(\\d\\d:\\d\\d)|every (${EVERY}))`;
const DATE_END_RE = new RegExp(`\\s+${DATE_TOK}\\s*$`, 'i');
export const realDay = (d: string) => { const t = new Date(`${d}T00:00:00Z`); return !isNaN(+t) && t.toISOString().slice(0, 10) === d; };
const realTime = (t: string) => +t.slice(0, 2) < 24 && +t.slice(3) < 60;
// A line as [what it says, its dates as typed]: 'Copy - 2 !2027-01-15' → ['Copy - 2', ' !2027-01-15'].
export function cutDates(s: string): [string, string] {
  if (!s.includes('!')) return [s, ''];
  let end = s.length;
  for (;;) {
    const m = s.slice(0, end).match(DATE_END_RE);
    if (!m || !s.slice(0, m.index!).trim() || (m[2] && !realDay(m[2])) || (m[3] && !realTime(m[3]))) break;
    end = m.index!;
  }
  return [s.slice(0, end), s.slice(end)];
}
export interface Dates { when?: string; by?: string; time?: string; every?: string }
// The dates in a line's tail. The last of each kind counts.
export function readDates(tail: string): Dates {
  const out: Dates = {};
  for (const m of tail.matchAll(new RegExp(DATE_TOK, 'gi'))) {
    if (m[2]) out[m[1] ? 'by' : 'when'] = m[2]; else if (m[3]) out.time = m[3]; else out.every = m[4]!.toLowerCase();
  }
  return out;
}
export const writeDates = (d: Dates) => `${d.when ? ` !${d.when}` : ''}${d.time ? ` !${d.time}` : ''}${d.every ? ` !every ${d.every}` : ''}${d.by ? ` !by ${d.by}` : ''}`;
// Changes the size at the end of a line, leaving the dates after it alone.
export const onSize = (raw: string, fn: (s: string) => string) => { const [body, tail] = cutDates(raw), [said, half] = cutHalf(body); return fn(said) + half + tail; };
const sizeOf = (line: string): RegExpMatchArray | null => { const m = line.match(SEP_RE) || line.match(UNIT_RE); return m && m[1]!.trim() && !/^[-–—:|=@]+$/.test(m[1]!.trim()) ? m : null; };
// A date still being typed after the size ('Copy - 2 !we'), or one that isn't a date, doesn't cost the line its size: the
// timer may be on it. → ['Copy - 2', ' !we']
export function cutHalf(s: string): [string, string] { const m = s.includes('!') && !sizeOf(s) && s.match(/^(.*\S)(\s+!(?:[^!]*|![^!]*))$/); return m && sizeOf(m[1]!) ? [m[1]!, m[2]!] : [s, '']; }
export const taskMatch = (line: string): RegExpMatchArray | null => sizeOf(cutHalf(cutDates(line)[0])[0]);

// `m`, `h` and `p` mean the same on every page; a bare number takes the page's default (plan: minutes, project:
// pomodoros). Every task gets `mins` (how long it takes on the clock, the breaks inside it included) and `focus`
// (its minutes of focus). A line written in pomodoros also gets `count`: `count != null` is how to tell them apart.
// Break words (`coffee - 10`) are a rest block on any page, so their bare number is minutes everywhere (`brk`).
export const defaultUnit = (kind: Kind, brk?: boolean): Unit => (brk || kind === 'plan' ? 'm' : 'p');
export const unitOf = (u: string | undefined, kind: Kind, brk?: boolean): Unit => { u = (u || '').toLowerCase(); return !u ? defaultUnit(kind, brk) : u.startsWith('h') ? 'h' : u.startsWith('m') ? 'm' : 'p'; };
// The next value up or down on a line's number when it's dragged (Grab a number): fives for minutes (ones under five, or
// with ⇧), half hours, whole pomodoros. An odd number goes to the nearest one on that scale first.
export const NUM_MAX: Record<Unit, number> = { m: 480, h: 12, p: 40 };
export function stepNumber(v: number, unit: Unit, dir: number, fine?: boolean): number {
  const s = unit === 'p' ? 1 : unit === 'h' ? (fine ? 0.25 : 0.5) : fine || v < 5 || (v === 5 && dir < 0) ? 1 : 5, min = unit === 'h' ? s : 1;
  const n = dir > 0 ? Math.floor(v / s + 1e-6) * s + s : Math.ceil(v / s - 1e-6) * s - s, max = Math.max(v, NUM_MAX[unit]);
  return Math.round(Math.max(Math.min(v, min), Math.min(max, n)) * 100) / 100;
}
// A bare number means the page's default unit, so a line moving to a page with a different default gets its unit
// written in (`- 2` becomes `- 2p`). Only bare task numbers change; everything else is left exactly as it was.
export function writeUnits(text: string, from: Kind | null, to: Kind): string {
  if (!from || from === to) return text;
  return text.split('\n').map((raw) => {
    const t = raw.trim(); if (!t || isComment(t) || isQuestion(t)) return raw;
    const core = t.replace(DONE_RE, '').replace(BULLET_RE, '').trim(), m = taskMatch(core);
    const brk = BREAK_RE.test(core);
    if (!m || m[3] || defaultUnit(from, brk) === defaultUnit(to, brk)) return raw;
    return onSize(raw, (s) => s.replace(/(\d+(?:\.\d+)?)(\.?\s*)$/, `$1${defaultUnit(from, brk)}$2`));
  }).join('\n');
}

// Indentation is the structure (docs/OUTLINE.md): a line belongs to the nearest line above it that is indented less.
export const DONE_RE = /^(?:✓|✔|\[x\])\s*/i;
export const KEY_SEP = ' › ';
export const indentOf = (raw: string) => { let c = 0; for (const ch of raw) { if (ch === ' ') c++; else if (ch === '\t') c += 2; else break; } return c; };
export const dedent = (raw: string, n: number) => { let i = 0, c = 0; while (i < raw.length && c < n && (raw[i] === ' ' || raw[i] === '\t')) { c += raw[i] === '\t' ? 2 : 1; i++; } return raw.slice(i); };
// The indentation in front of a line, as typed.
export const leadOf = (raw: string) => raw.match(/^[ \t]*/)![0];
