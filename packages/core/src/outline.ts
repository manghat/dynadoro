// Changes to a page's shape, worked out on its text: check off, move, drop. Ported from web/app.js.
import type { Kind, Line, LineKey } from "./types";
import type { PLine } from "./ctx";
import type { Parse } from "./parse";
import { DONE_RE, MD_BOX_RE, cutDates, dedent, leadOf, writeDates } from "./text";
import { Days } from "./dates";
import type { Base } from "./ctx";
import type { Doc } from "./types";

/** `order[new line] = old line`, so what's kept per line can follow it. */
export interface Moved { text: string; order: number[]; at: number; shift: number }
interface DropOpts { above?: number; min?: number }

const PLAIN = ["blank", "q", "comment", "code", "sub"];
/** The item line f belongs to (itself, unless it's a subline), and the last of an item's own sublines (or the item). */
export const itemOf = (L: Line[], f: number): number => (L[f]?.type === "sub" ? (L[f].at as number) : f);
/** Lines, with each subline standing for its item. */
const itemsOf = (L: PLine[], fs: number[]) => (fs.some((f) => L[f]?.type === "sub") ? [...new Set(fs.map((f) => itemOf(L, f)))] : fs);
export const subEnd = (L: Line[], f: number): number => { while (L[f + 1]?.type === "sub") f++; return f; };

export type Outline = ReturnType<typeof makeOutline>;
export function makeOutline({ parseLines, today }: Base & Parse) {
  // ⌘⇧↵ on page lines `fs`: check them off, or uncheck them when they're all done already.
  // Unchecking a line that's only done because a parent is checked moves the check down: the parent is unchecked
  // and everything else that was done under it gets its own ✓, so only that line (and the branches around it) reopen.
  // Returns { text, delta } (characters added per line, for the caret) or null.
  function toggleChecks(text: string, kind: Kind, fs: number[]): { text: string; delta: Map<number, number> } | null {
    const raws = text.split('\n'), L = parseLines(text, kind), delta = new Map<number, number>();
    fs = itemsOf(L, fs).filter((f) => L[f] && !PLAIN.includes(L[f].type));
    if (!fs.length) return null;
    const lead = (f: number) => leadOf(raws[f]!);
    // A Markdown checkbox (`- [ ] `) is ticked in place; any other line gets a ✓ in front.
    const box = (f: number, ch: string) => { const w = lead(f), m = raws[f]!.slice(w.length).match(MD_BOX_RE); if (!m) return false; const at = w.length + m[0].indexOf('[') + 1; raws[f] = raws[f]!.slice(0, at) + ch + raws[f]!.slice(at + 1); delta.set(f, 0); return true; };
    // A line that repeats goes to its next day when it's checked off, and back to today when it's unchecked.
    const turn = (f: number, done: boolean) => { const to = Days.turn(L[f]!.dates, done, Days.day(today())); if (to) raws[f] = cutDates(raws[f]!)[0].trimEnd() + writeDates(to); };
    const on = (f: number) => { if (L[f]!.own) return; turn(f, true); if (box(f, 'x')) return; const w = lead(f); raws[f] = w + '✓ ' + raws[f]!.slice(w.length); delta.set(f, 2); };
    const off = (f: number) => { if (!L[f]!.own || delta.has(f)) return; turn(f, false); if (box(f, ' ')) return; const w = lead(f), m = raws[f]!.slice(w.length).match(DONE_RE)!; raws[f] = w + raws[f]!.slice(w.length + m[0].length); delta.set(f, -m[0].length); };
    if (!fs.every((f) => L[f]!.done)) { fs.forEach(on); return { text: raws.join('\n'), delta }; }
    const path = new Set(fs), above = new Set<number>();
    fs.forEach((f) => { for (let a = L[f]!.parent; a >= 0; a = L[a]!.parent) { path.add(a); above.add(a); } });
    fs.forEach(off); above.forEach(off);
    // Everything else that was done under a reopened line keeps its own ✓.
    above.forEach((a) => {
      if (!L[a]!.done || fs.includes(a)) return;
      L.forEach((c) => { if (c.parent === a && !path.has(c.line) && !PLAIN.includes(c.type)) on(c.line); });
    });
    return { text: raws.join('\n'), delta };
  }
  // ⌥⇧↑ / ⌥⇧↓: move line f with its children, within page lines lo..hi (what the editor shows).
  // Past a sibling it swaps. At the first or last child it leaves its parent: into the end (↑) or the start (↓) of the
  // parent's neighbouring branch if that has children, otherwise out, next to the parent. It never turns a plain
  // step into a branch; Tab does that. Returns { text, order, at, shift, unfold } or null:
  // order[newLine] = oldLine, at = the line's new index, shift = indent change, unfold = a key to open.
  function moveBlock(text: string, kind: Kind, f: number, dir: number, lo: number, hi: number): (Moved & { unfold: LineKey | null }) | null {
    const raws = text.split('\n'), L = parseLines(text, kind), l = L[f]!;
    if (!l || l.type === 'blank' || l.type === 'sub') return null;
    const idx = (a: number, b: number) => { const o: number[] = []; for (let i = a; i <= b; i++) o.push(i); return o; };
    const block = idx(f, l.end);
    let order: number[], shift = 0, unfold: LineKey | null = null;
    // A sibling above or below: swap.
    let g = -1;
    if (dir < 0) { for (let i = f - 1; i >= lo; i--) { if (L[i]!.type === 'blank' || L[i]!.type === 'sub') continue; if (i === l.parent || L[i]!.ind < l.ind) break; if (L[i]!.parent === l.parent) { g = i; break; } } }
    else { for (let i = l.end + 1; i <= hi; i++) { if (L[i]!.type === 'blank') continue; if (L[i]!.parent === l.parent) g = i; break; } }
    if (g >= 0) {
      order = dir < 0
        ? [...idx(0, g - 1), ...block, ...idx(L[g]!.end + 1, f - 1), ...idx(g, L[g]!.end), ...idx(l.end + 1, raws.length - 1)]
        : [...idx(0, f - 1), ...idx(g, L[g]!.end), ...idx(l.end + 1, g - 1), ...block, ...idx(L[g]!.end + 1, raws.length - 1)];
    } else {
      // Leaving the parent. Not past the edge of what's shown (a zoomed branch keeps its lines).
      const p = l.parent; if (p < lo || p > hi) return null;
      const P = L[p]!, kidInd = (q: number) => { for (let i = q + 1; i <= L[q]!.end; i++) if (L[i]!.ind >= 0 && L[i]!.type !== 'sub') return L[i]!.ind; return L[q]!.ind + 2; };
      let q = -1;
      if (dir < 0) { for (let i = p - 1; i >= lo; i--) { if (L[i]!.type === 'blank') continue; if (L[i]!.parent === P.parent) q = i; if (L[i]!.ind <= P.ind) break; } }
      else { for (let i = P.end + 1; i <= hi; i++) { if (L[i]!.type === 'blank') continue; if (L[i]!.parent === P.parent) q = i; break; } }
      if (q >= 0 && L[q]!.kids) {
        shift = kidInd(q) - l.ind; unfold = L[q]!.key;
        order = dir < 0
          ? [...idx(0, L[q]!.end), ...block, ...idx(L[q]!.end + 1, f - 1), ...idx(l.end + 1, raws.length - 1)]
          : [...idx(0, f - 1), ...idx(l.end + 1, subEnd(L, q)), ...block, ...idx(subEnd(L, q) + 1, raws.length - 1)];
      } else {
        shift = P.ind - l.ind;
        order = dir < 0
          ? [...idx(0, p - 1), ...block, ...idx(p, f - 1), ...idx(l.end + 1, raws.length - 1)]
          : [...idx(0, f - 1), ...idx(l.end + 1, P.end), ...block, ...idx(P.end + 1, raws.length - 1)];
      }
    }
    const inBlock = (i: number) => i >= f && i <= l.end;
    const out = order.map((i) => (inBlock(i) && shift && raws[i]!.trim() ? (shift > 0 ? ' '.repeat(shift) + raws[i]! : dedent(raws[i]!, -shift)) : raws[i]!));
    return { text: out.join('\n'), order, at: order.indexOf(f), shift, unfold };
  }
  // A dragged line f takes its subtree along (folded and hidden-done lines too, as ⌥⇧↑↓ does). `f` can also be a list of
  // lines (the tops of a selection): each goes with its subtree, and they land together as siblings, in their order.
  // They're dropped in the gap before page line `at` (the next line shown, or the end of what's shown), at a depth
  // picked by where you let go. `above` is the line shown above the gap (default: the nearest line above it), `min` the
  // shallowest depth allowed (inside a zoom, one under the zoomed line, so a block can't leave the branch).
  const dragBlocks = (L: PLine[], f: number | number[]) => itemsOf(L, Array.isArray(f) ? f : [f]).filter((x) => L[x] && L[x]!.type !== 'blank').sort((x, y) => x - y)
    .filter((x, _, a) => !a.some((y) => y < x && x <= L[y]!.end)).map((x): [number, number] => [x, L[x]!.end]);
  // A gap between an item and its sublines isn't one: the drop goes after them.
  const pastSubs = (L: PLine[], at: number) => { while (L[at]?.type === 'sub') at++; return at; };
  // The depths a drop can take there, shallowest first, each with the indentation it gets and the parent it lands under:
  // never deeper than one level under the line above, never so shallow that the line below would become its child.
  function dropDepths(text: string, kind: Kind, f: number | number[], at: number, o: DropOpts = {}): { depth: number; ind: number; parent: number }[] {
    const L = parseLines(text, kind), bs = dragBlocks(L, f);
    at = pastSubs(L, at);
    if (!bs.length || at < 0 || at > L.length || bs.some(([a, e]) => at > a && at <= e)) return [];
    const out = (i: number) => !bs.some(([a, e]) => i >= a && i <= e);
    let A: PLine | null = o.above != null ? L[itemOf(L, o.above)] ?? null : null;
    if (o.above == null) for (let i = at - 1; i >= 0; i--) if (out(i) && L[i]!.type !== 'blank') { A = L[itemOf(L, i)]!; break; }
    if (A && (A.type === 'blank' || !out(A.line))) A = null;
    let B: PLine | null = null; for (let i = at; i < L.length; i++) if (out(i) && L[i]!.type !== 'blank') { B = L[i]!; break; }
    const lo = Math.max(o.min || 0, B ? B.depth : 0), hi = A ? A.depth + 1 : 0, res: { depth: number; ind: number; parent: number }[] = [];
    for (let d = lo; d <= hi; d++) {
      let ind: number, parent: PLine | null = null;
      if (A && d === A.depth + 1) {
        parent = A;
        const from = A.line, kid = L.find((x) => x.parent === from && x.type !== 'blank' && x.type !== 'sub');
        ind = kid ? kid.ind : A.ind + 2;
      } else if (A) {
        let x: PLine = A; while (x.depth > d) x = L[x.parent]!;
        ind = x.ind; parent = x.parent >= 0 ? L[x.parent]! : null;
      } else ind = B ? B.ind : L[bs[0]![0]]!.ind;
      res.push({ depth: d, ind, parent: parent ? parent.line : -1 });
    }
    return res;
  }
  // Drop it there: { text, order, at, shift, shiftOf, tops, parent } (order[newLine] = oldLine, as moveBlock; `at` and
  // `tops` the new lines of the moved tops; shiftOf(oldLine) its indent change), or null when the drop changes nothing.
  // The depth is clamped to what dropDepths allows. Under its new parent the block goes where the gap is, but never past
  // the end of that parent's branch: lines hidden in the gap (folded, done, not matching a search) that belong
  // elsewhere stay where they were.
  function dropBlock(text: string, kind: Kind, f: number | number[], at: number, depth: number, o: DropOpts = {}): (Moved & { tops: number[]; shiftOf(i: number): number; parent: LineKey | null }) | null {
    const ds = dropDepths(text, kind, f, at, o); if (!ds.length) return null;
    const raws = text.split('\n'), L = parseLines(text, kind), bs = dragBlocks(L, f);
    at = pastSubs(L, at);
    const blockOf = (i: number) => bs.find(([a, e]) => i >= a && i <= e), out = (i: number) => !blockOf(i);
    const pick = ds.find((x) => x.depth === depth) || (depth < ds[0]!.depth ? ds[0]! : ds[ds.length - 1]!);
    let ip = at;
    if (pick.parent >= 0) {
      const pe = L[pick.parent]!.end + 1;
      for (let i = pe; i < at; i++) if (out(i) && L[i]!.type !== 'blank') { ip = pe; break; }
    }
    const kept: number[] = [], moved: number[] = [];
    raws.forEach((_, i) => (out(i) ? kept : moved).push(i));
    const order = [...kept.filter((i) => i < ip), ...moved, ...kept.filter((i) => i >= ip)];
    const shiftOf = (i: number) => { const b = blockOf(i); return b ? pick.ind - L[b[0]]!.ind : 0; };
    const outText = order.map((i) => { const sh = shiftOf(i); return sh && raws[i]!.trim() ? (sh > 0 ? ' '.repeat(sh) + raws[i]! : dedent(raws[i]!, -sh)) : raws[i]!; }).join('\n');
    if (outText === text) return null;
    const tops = bs.map(([a]) => order.indexOf(a));
    return { text: outText, order, at: tops[0]!, tops, shift: shiftOf(bs[0]![0]), shiftOf, parent: pick.parent >= 0 ? L[pick.parent]!.key : null };
  }
  // One line and what's under it as a page of its own, for sharing (docs/SYNC.md, "Sharing one line"). The only place
  // that cuts it out: nothing else about the page may be in here.
  function branchPage(doc: Pick<Doc, "kind" | "text">, line: number): { kind: Kind; name: string; text: string } | null {
    const l = parseLines(doc.text, doc.kind)[line]; if (!l || l.type === 'blank' || l.type === 'code') return null;
    const text = doc.text.split('\n').slice(line, l.end + 1).map((raw) => (raw.trim() ? dedent(raw, l.ind) : '')).join('\n');
    return { kind: doc.kind, name: l.title!.slice(0, 60), text };
  }
  return { toggleChecks, moveBlock, dropDepths, dropBlock, branchPage };
}
