// Random pages, the same ones for the same seed. A failing test prints its seed.
import type { Doc, Kind } from "../src/types";

export type Rand = ReturnType<typeof rng>;
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n: number) => Math.floor(next() * n);
  /** A seed of its own for something extra, without moving this one on: every other choice stays the same. */
  const peek = () => a ^ 0x5bd1e995;
  return { next, int, peek, chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]): T => xs[int(xs.length)]! };
}

const WORDS = ["Copy", "Build", "auth", "Email Sam", "Launch", "Pricing", "Hero", "deploy", "read chapter 5", "Write (draft)", "**Bold** plan", "a _b_ c", "`code - 2`", "~~old~~ new", "UI/UX", "Ünïcode 🍅", "see www.example.com", "<b>x</b> & y"];
const RESTS = ["break", "lunch", "coffee", "walk", "Long break"];
const TAILS = ["", "", "", " - 1", " - 2", " - 5", " - 20", " - 45", " - 15m", " - 1h", " - 1.5h", " - 2p", " - 3p", " - 1p", ": 30", " 25m", " - 0", " - 2🍅", " – 10", " - 1h 30m"];
const LINKS = ["[[Launch]]", "[[Launch › Copy]]", "[[Today]]", "[[Nope]]", "[doc](https://x.co/a_b)", "https://x.co/?a=1", "[[Copy]]"];
const QUESTIONS = ["? finish", "? left", "? focus", "? breaks", "? next", "? total", "? done", "? days", "? wins", "?", "? now", "? hm"];
const ODD = ["# later", "## Heading **b**", "// quiet", "#idea", "---", "> quote _x_", "1. first - 2", "* star - 1", "- dash - 2", "[x] done - 1", "```", "```js", "x()```", "~~~", "```one line```", "-", "✓", "- [ ] box - 1", "- [x] box - 1"];

const SUBS = ["//> call Sam first", "//> buy milk - 20 #work", "//> **b** [[Launch]]", "//> ", "//>", "//> ? left", "//> ```", "//>x"], NO_SUBS = process.env.SUBS === "0";

const DATES = [" !2027-01-15", " !by 2027-02-01", " !14:00", " !every fri", " !every 2 weeks", " !2027-01-15 !by 2027-02-01", " !2027-01-15 !every 1st", " !2027-02-30", " !25:00", " !soon", "!2027-01-15", " !2027-01-15 then more"], NO_DATES = process.env.DATES === "0";

function line(r: Rand, asked: boolean) {
  const x = r.next();
  if (x < 0.07) return "";
  if (x < 0.16) return asked ? r.pick(QUESTIONS) : "";
  if (x < 0.25) return r.pick(ODD);
  const words = r.chance(0.12) ? r.pick(RESTS) : r.chance(0.14) ? `${r.pick(LINKS)}${r.chance(0.3) ? " more" : ""}` : r.pick(WORDS);
  return `${r.chance(0.2) ? "✓ " : ""}${words}${r.chance(0.15) ? r.pick([" #deep", " #work/clients", " #x"]) : ""}${r.pick(TAILS)}`;
}
export function pageText(r: Rand, max = 14, asked = true): string {
  const out: string[] = [], subs = NO_SUBS ? null : rng(r.peek()), dates = NO_DATES ? null : rng(r.peek() ^ 0x2f6e2b1); let depth = 0;
  for (let i = 1 + r.int(max); i > 0; i--) {
    depth = Math.max(0, Math.min(5, depth + r.pick([-2, -1, -1, 0, 0, 0, 1, 1])));
    if (!out.length) depth = 0;
    let t = line(r, asked);
    // Dates at the end of some lines, real and not. DATES=0 leaves them out (and the same pages otherwise).
    if (t && dates?.chance(0.2)) t += dates.pick(DATES);
    out.push(t && (r.chance(0.04) ? "\t".repeat(depth) : " ".repeat(depth * 2 + (r.chance(0.04) ? 1 : 0))) + t);
    // Sublines, right under a line or somewhere they don't belong. SUBS=0 leaves them out (and the same pages otherwise).
    if (subs) for (let k = subs.chance(0.18) ? 1 + subs.int(2) : 0; k > 0; k--) out.push(" ".repeat(depth * 2 + subs.pick([2, 2, 2, 4, 0])) + subs.pick(SUBS));
  }
  return out.join("\n");
}
export function page(r: Rand, id: string, kind: Kind = r.pick(["plan", "project"]), name = id, max = 14): Doc {
  return { id, kind, name, text: pageText(r, max), progress: {}, took: {}, folded: {}, zoom: null, created: 0, updated: 0, dir: "", file: null, meta: [] };
}
