// Plain-text helpers the editor needs on its own: indentation, a number's next value, where a dragged line may land,
// and the smallest set of changes between two versions of a page. No DOM, no CodeMirror state.
import { SUB_RE, codeFences, type Kind, type Line, type Unit } from "@dynadoro/core";

export const leadOf = (raw: string) => /^[ \t]*/.exec(raw)![0];
/** Indentation in columns: a tab counts as two, as the parser has it. */
export const columns = (lead: string) => { let c = 0; for (const ch of lead) c += ch === "\t" ? 2 : 1; return c; };
/** Takes `n` columns off a line's indentation. */
export const dedent = (raw: string, n: number) => {
  let i = 0, c = 0;
  while (i < raw.length && c < n && (raw[i] === " " || raw[i] === "\t")) { c += raw[i] === "\t" ? 2 : 1; i++; }
  return raw.slice(i);
};
/** How long each line's subline mark (`//> `) is, 0 for a line that isn't one. As the parser has it: indented, right under
 *  an item or another of its sublines. The mark is never drawn, so the caret treats it like indentation. */
export function subMarks(text: string): number[] {
  if (!text.includes("//>")) return [];
  const raws = text.split("\n"), code = codeFences(raws); let host = Infinity;
  return raws.map((raw, i) => {
    const lead = leadOf(raw), ind = columns(lead), m = i in code || ind <= host ? null : SUB_RE.exec(raw.slice(lead.length));
    if (m) return m[0].length;
    host = i in code || !raw.trim() ? Infinity : ind; return 0;
  });
}
export const CHECK_RE = /^(?:✓|✔|\[x\])\s*/i;
export const BOX_RE = /^[-*+]\s+\[( |x|X)\](?=\s|$)\s*/;

const NUM_MAX: Record<Unit, number> = { m: 480, h: 12, p: 40 };
/** The next value up or down when a number is turned: fives for minutes (ones under five, or `fine`), half hours, whole pomodoros. */
export function stepNumber(v: number, unit: Unit, dir: number, fine = false): number {
  const s = unit === "p" ? 1 : unit === "h" ? (fine ? 0.25 : 0.5) : fine || v < 5 || (v === 5 && dir < 0) ? 1 : 5, min = unit === "h" ? s : 1;
  const n = dir > 0 ? Math.floor(v / s + 1e-6) * s + s : Math.ceil(v / s - 1e-6) * s - s, max = Math.max(v, NUM_MAX[unit]);
  return Math.round(Math.max(Math.min(v, min), Math.min(max, n)) * 100) / 100;
}
export const defaultUnit = (kind: Kind, isBreak: boolean): Unit => (isBreak || kind === "plan" ? "m" : "p");

export interface DropDepth { depth: number; ind: number }
/** The depths a block dropped before page line `at` can take, shallowest first: never deeper than one level under the
 *  line shown above, never so shallow that the line below would become its child. `core` clamps again when it drops. */
export function dropDepths(L: Line[], moved: [number, number][], at: number, above: number, min: number): DropDepth[] {
  const out = (i: number) => !moved.some(([a, e]) => i >= a && i <= e);
  const A = above >= 0 ? L[above] : undefined;
  let B: Line | undefined;
  for (let i = at; i < L.length; i++) if (out(i) && L[i].type !== "blank") { B = L[i]; break; }
  const lo = Math.max(min, B ? B.depth : 0), hi = A ? A.depth + 1 : 0, res: DropDepth[] = [];
  for (let d = lo; d <= hi; d++) {
    let ind: number;
    if (A && d === A.depth + 1) { const kid = L.find((x) => x.parent === A.line && x.type !== "blank" && x.type !== "sub"); ind = kid ? kid.ind : A.ind + 2; }
    else if (A) { let x = A; while (x.depth > d) x = L[x.parent]; ind = x.ind; }
    else ind = B ? B.ind : L[moved[0][0]].ind;
    res.push({ depth: d, ind });
  }
  return res;
}

export interface Change { from: number; to: number; insert: string }
/** What turns `a` into `b`, touching as little as possible, so carets, undo and what's on screen stay put. */
export function diffText(a: string, b: string): Change[] {
  if (a === b) return [];
  const A = a.split("\n"), B = b.split("\n");
  let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let q = 0; while (q < A.length - p && q < B.length - p && A[A.length - 1 - q] === B[B.length - 1 - q]) q++;
  const n = A.length - p - q, m = B.length - p - q, hunks: [number, number, number, number][] = [];
  if (n && m && n * m <= 400_000) {
    const W = m + 1, T = new Uint32Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i * W + j] = A[p + i] === B[p + j] ? T[(i + 1) * W + j + 1] + 1 : Math.max(T[(i + 1) * W + j], T[i * W + j + 1]);
    let i = 0, j = 0, i0 = 0, j0 = 0;
    const cut = () => { if (i > i0 || j > j0) hunks.push([p + i0, p + i, p + j0, p + j]); };
    while (i < n && j < m) {
      if (A[p + i] === B[p + j]) { cut(); i++; j++; i0 = i; j0 = j; }
      else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) i++; else j++;
    }
    i = n; j = m; cut();
  } else hunks.push([p, p + n, p, p + m]);
  const at = [0]; for (const l of A) at.push(at[at.length - 1] + l.length + 1);
  const res: Change[] = [];
  for (const [i0, i1, j0, j1] of hunks) {
    if (i1 - i0 === j1 - j0) {
      for (let k = 0; k < i1 - i0; k++) {
        const x = A[i0 + k], y = B[j0 + k]; if (x === y) continue;
        let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++;
        let e = 0; while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
        res.push({ from: at[i0 + k] + s, to: at[i0 + k] + x.length - e, insert: y.slice(s, y.length - e) });
      }
      continue;
    }
    // Whole lines, each with the newline after it. The page's last line has none, so there the one before it is used.
    let from = at[i0], to = at[i1], insert = B.slice(j0, j1).map((l) => l + "\n").join("");
    if (from > a.length) { from = to = a.length; insert = "\n" + insert.slice(0, -1); }
    else if (to > a.length) { to = a.length; if (insert) insert = insert.slice(0, -1); else from = Math.max(0, from - 1); }
    res.push({ from, to, insert });
  }
  return res;
}
