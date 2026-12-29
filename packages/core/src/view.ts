// Which lines of a page show: folds, zoom, hide done, a tag filter and search; and how each is marked. Ported from web/app.js.
import type { Doc, Hit, LineKey, PageSummary } from "./types";
import type { Base, PLine } from "./ctx";
import type { Clock } from "./clock";
import type { Links } from "./links";
import type { Pages } from "./pages";
import type { Parse } from "./parse";
import type { Plan } from "./plan";
import type { Rollup } from "./rollup";
import { itemOf, subEnd } from "./outline";
import { SUB_RE, TAG_RE, fmtDur, plural } from "./text";

type Term = { tag: string; text?: undefined } | { text: string; tag?: undefined };

// Folding keeps the length (one UTF-16 unit in, one out), so offsets in the folded text are offsets in the line.
const foldCh = (c: string) => { const f = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); return f.length === 1 ? f : c.toLowerCase().length === 1 ? c.toLowerCase() : c; };
const foldMemo = new Map<string, string>();
function fold(s: string): string {
  const had = foldMemo.get(s); if (had != null) return had;
  let v = ''; for (let i = 0; i < s.length; i++) v += foldCh(s[i]!);
  if (foldMemo.size > 4000) foldMemo.clear();
  foldMemo.set(s, v); return v;
}
// "call mom" #work later → [{ text: 'call mom' }, { tag: 'work' }, { text: 'later' }]. A tag matches by its start,
// so results don't vanish while you type it.
function findTerms(q: string): Term[] {
  const out: Term[] = [];
  for (const m of String(q || '').matchAll(/"([^"]*)"?|(\S+)/g)) {
    const s = m[1] != null ? m[1].trim() : m[2]!; if (!s || s === '#') continue;
    const tm = m[1] == null && s.match(/^#(\p{L}[\p{L}\p{N}_/-]*)$/u);
    out.push(tm ? { tag: tm[1]!.toLowerCase() } : { text: fold(s) });
  }
  return out;
}
const termIn = (l: PLine, hay: string, t: Term) => (t.tag ? (l.tags || []).some((x) => x.startsWith(t.tag!)) : hay.includes(t.text!));
// Where the words are in a line's text (after its indentation): [[start, end], …], merged.
export function hitRanges(text: string, terms: Term[]): [number, number][] {
  const h = fold(text), rs: [number, number][] = [];
  terms.forEach((t) => {
    const tag = t.tag, word = t.text || '';
    if (tag) { for (const m of text.matchAll(TAG_RE)) if (m[2]!.toLowerCase().startsWith(tag)) rs.push([m.index + m[1]!.length, m.index + m[0].length]); return; }
    for (let i = h.indexOf(word); word && i >= 0; i = h.indexOf(word, i + word.length)) rs.push([i, i + word.length]);
  });
  rs.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  rs.forEach((r) => { const p = out[out.length - 1]; if (p && r[0] <= p[1]) p[1] = Math.max(p[1], r[1]); else out.push([...r]); });
  return out;
}

export function makeView(c: Base & Parse & Rollup & Clock & Plan & Links & Pages) {
  const { parseLines, scopeRange, lineUp, keysOf, doneBranches, litLines, litFrom, docById, docName, rollup, projectTasks, projectStats, isOpen, isActive, runSnap, locate, tookOf, runTaskLine, planSnapshot, planSchedule, fmtTime, nextTask, pageFrac, wholeP, fmtU, fracU } = c;

  // ─── Search ───
  // The lines of a page that match: every word in the line or in a line it sits under, at least one in the line itself.
  const hitMemo = new Map<string, { text: string; q: string; hits: PLine[] }>();
  function findHits(d: Doc, q: string): PLine[] {
    const m = hitMemo.get(d.id);
    if (m && m.text === d.text && m.q === q) return m.hits;
    const terms = findTerms(q), L = parseLines(d.text, d.kind), raw = d.text.split('\n'), hits: PLine[] = [];
    const hay = (i: number) => { const t = (raw[i] || '').trim(); return fold(L[i]!.type === 'sub' ? t.replace(SUB_RE, '') : t); };
    if (terms.length) L.forEach((l) => {
      if (l.type === 'blank') return;
      const own = terms.map((t) => termIn(l, hay(l.line), t));
      if (!own.some(Boolean)) return;
      const above = (t: Term) => { for (let a = l.parent; a >= 0; a = L[a]!.parent) if (termIn(L[a]!, hay(a), t)) return true; return false; };
      if (terms.every((t, i) => own[i]! || above(t))) hits.push(l);
    });
    hitMemo.set(d.id, { text: d.text, q, hits });
    return hits;
  }
  // A subline's mark is never drawn, so nothing is found in it.
  const rangesIn = (l: PLine, terms: Term[]) => {
    const n = l.type === 'sub' ? l.raw.length - l.raw.trimStart().replace(SUB_RE, '').length : 0;
    return hitRanges(l.raw.slice(n), terms).map(([a, b]): [number, number] => [a + n, b + n]);
  };
  function find(q: string, docId?: string): Hit[] {
    const terms = findTerms(q);
    return c.S.docs.filter((d) => !docId || d.id === docId).flatMap((d) => findHits(d, q).map((l) => ({ docId: d.id, line: l.line, ranges: rangesIn(l, terms) })));
  }

  // Hide done (⇧⌘H, View → Hide Done; docs/PRODUCT.md "Hide done"), as Dynalist hides checked items: the page lines to
  // leave out, each with everything under it. Done means what the page shows as done: checked (or under a checked
  // line), or a branch with nothing left open. A line that has just become done stays for DONE_GRACE first, so its
  // check (and a win's flash) is seen; the editor settles it away after. A line you jumped to stays (doneShown).
  const DONE_GRACE = 1800, doneSeen = new Map<string, { text: string; at: Map<LineKey, number> }>(), doneShown = new Map<string, Set<LineKey>>();
  let settleAt = Infinity; // when the next one goes: tick() redraws then
  // When each done line became done, so it's only a line done just now that stays. Lines are known by their key, which has
  // the names above it: when one of those is renamed, what's under it was done all along and mustn't show again. So a done
  // line with a new key takes the time of the same words, or the same place, in the text before. `arrived`: the text came
  // from another device, and a line that's new here and already done goes straight away.
  function noteDone(d: Doc, arrived = false): Map<LineKey, number> {
    const L = parseLines(d.text, d.kind), branches = doneBranches(d), now = c.now(), was = doneSeen.get(d.id), at = new Map<LineKey, number>();
    const fresh = L.filter((l) => {
      if (l.type === 'blank' || !(l.done || branches.has(l.key))) return false;
      if (was && !was.at.has(l.key)) return true;
      at.set(l.key, was?.at.get(l.key) ?? 0); return false;
    });
    if (was && fresh.length) {
      const A = parseLines(was.text, d.kind), old = was.text.split('\n'), raws = d.text.split('\n'), had = keysOf(A), left = new Map<string, number[]>();
      A.forEach((o, i) => { if (o.type !== 'blank' && was.at.has(o.key) && !at.has(o.key)) { const k = old[i]!.trim(); left.set(k, [...(left.get(k) ?? []), was.at.get(o.key)!]); } });
      const from = new Map(lineUp(was.text, d.text).map(([i, j]) => [j, A[i]]));
      for (const l of fresh) {
        const same = left.get(raws[l.line]!.trim())?.shift(), o = from.get(l.line);
        at.set(l.key, same ?? (o && was.at.has(o.key) ? was.at.get(o.key)! : arrived && !had.has(l.key) && !(o && o.type !== 'blank') ? 0 : now));
      }
    }
    doneSeen.set(d.id, { text: d.text, at });
    return at;
  }
  // Pages changed on another device: noted now, also for the ones that aren't open, so opening one later shows nothing twice.
  const arrivedDone = () => { if (c.S.settings.hideDone) for (const d of c.S.docs) if (doneSeen.has(d.id)) noteDone(d, true); };
  function hideDoneLines(d: Doc): Set<number> | null {
    if (!c.S.settings.hideDone) { doneSeen.clear(); return null; }
    const L = parseLines(d.text, d.kind), at = noteDone(d), now = c.now(), keep = doneShown.get(d.id);
    const hide = new Set<number>();
    L.forEach((l) => {
      if (l.type === 'blank' || l.type === 'sub' || !at.has(l.key)) return; // a subline goes when its item does
      const left = at.get(l.key)! + DONE_GRACE - now;
      if (keep && keep.has(l.key)) return;
      if (left > 0) { settleAt = Math.min(settleAt, now + left); return; }
      hide.add(l.line);
    });
    return hide;
  }
  // Keep a done line (and what it sits under) on the page while hiding done, e.g. when a tag or link brings you to it.
  function keepDone(d: Doc, f: number) {
    if (!c.S.settings.hideDone) return;
    const L = parseLines(d.text, d.kind); if (!L[f]) return;
    const branches = doneBranches(d), done: LineKey[] = [];
    for (let a = f; a >= 0; a = L[a]!.parent) if (L[a]!.done || branches.has(L[a]!.key)) done.push(L[a]!.key);
    if (!done.length) return;
    let k = doneShown.get(d.id); if (!k) doneShown.set(d.id, (k = new Set()));
    for (const x of done) k.add(x);
  }
  const forgetDone = () => { doneSeen.clear(); doneShown.clear(); };
  const settled = () => { if (c.now() < settleAt) return false; settleAt = Infinity; return true; };

  // Every line of the page, hidden or not, and the zoomed branch's range. There's never an empty page to type into: a
  // search or hide done that would leave nothing shows everything instead.
  function view(d: Doc, opts: { search?: string; tag?: string } = {}) {
    const L = parseLines(d.text, d.kind), folded = d.folded || {}, hidden = L.map(() => true);
    let from = 0, to = L.length - 1, root: number | null = null;
    if (d.zoom) { const r = L.findIndex((l) => l.type !== 'blank' && l.key === d.zoom); if (r >= 0) { root = r; from = r + 1; to = L[r]!.end; } }
    const inside = (only: Set<number>) => [...only].some((i) => i >= from && i <= to);
    const q = opts.search?.trim(), hits = q ? findHits(d, q) : [];
    // Lines that show but step back. A search that finds nothing here leaves the whole page, dimmed.
    const lit = q ? litFrom(L, hits) : opts.tag ? litLines(L, opts.tag) : null, dim = L.map((l) => !!lit && !lit.has(l.line));
    let only: Set<number> | null = null;
    if (q) {
      only = new Set();
      for (const l of hits) { only.add(l.line); for (let a = l.parent; a >= 0 && !only.has(a); a = L[a]!.parent) only.add(a); }
      // An item that shows brings its sublines.
      for (const l of L) if (l.type === 'sub' && only.has(l.at!)) only.add(l.line);
      if (!inside(only)) only = null;
    }
    if (only) { for (const i of only) if (i >= from && i <= to) hidden[i] = false; return { from, to, root, hidden, dim: L.map(() => false) }; }
    const hide = hideDoneLines(d);
    const show = (leaveOut: Set<number> | null) => {
      let any = false;
      for (let i = from; i <= to; i++) {
        const l = L[i]!;
        if (leaveOut?.has(i)) { i = l.end; continue; }
        hidden[i] = false; if (l.type !== 'blank') any = true;
        // A folded item keeps its sublines on show: they're part of it, not under it.
        if (l.kids && folded[l.key]) { for (let j = i + 1; j <= subEnd(L, i); j++) hidden[j] = false; i = l.end; }
      }
      return any;
    };
    if (!show(hide) && hide?.size) { hidden.fill(true); show(null); }
    return { from, to, root, hidden, dim };
  }
  function unhide(d: Doc, f: number): boolean {
    const L = parseLines(d.text, d.kind), l = L[f]; if (!l) return false;
    keepDone(d, f);
    const rg = scopeRange(L, d.zoom);
    if (d.zoom && !(rg && f > rg[2]! && f <= rg[1])) d.zoom = null;
    for (let a = L[itemOf(L, f)]!.parent; a >= 0; a = L[a]!.parent) if (d.folded) delete d.folded[L[a]!.key];
    return true;
  }

  // ─── How lines are marked: done, running, and in focus mode everything off the running branch fades back ───
  function runMarks(doc: Doc): string[] {
    const r = c.run, L = parseLines(doc.text, doc.kind), marks = L.map(() => '');
    L.forEach((l) => { if (l.done) marks[l.line] = 'ln-done'; });
    doneBranches(doc).forEach((k) => { const l = L.find((x) => x.type !== 'blank' && x.key === k); if (l) marks[l.line] = 'ln-done'; });
    if (doc.kind === 'plan') {
      if (!r || r.docId !== doc.id || r.kind !== 'plan' || !r.items) return marks;
      const items = runSnap(doc, r);
      const idx = r.phase === 'done' || r.curKey == null ? items.length : locate(items, r.curKey, r.index);
      items.forEach((x, i) => {
        // A block whose time ran out unchecked isn't done: it stays lit, asking.
        if (i < idx) marks[x.line] = !x.isBreak && tookOf(r.log, x.key) ? '' : 'ln-done';
        else if (i === idx && isActive(r) && !r.won) marks[x.line] = 'ln-now' + (x.isBreak ? ' b' : '');
      });
      // A branch is done once the timer has passed every step in it.
      L.forEach((l) => {
        if (l.type !== 'group') return;
        const mine = items.map((x, i) => (x.line > l.line && x.line <= l.end ? i : -1)).filter((i) => i >= 0);
        if (mine.length && mine.every((i) => i < idx)) marks[l.line] = 'ln-done';
      });
    } else {
      const liveKey = r && r.docId === doc.id && r.kind === 'project' && !r.isBreak && isActive(r) ? r.taskKey : null;
      projectTasks(doc).forEach((x) => {
        if (x.key === liveKey) marks[x.line] = 'ln-now' + (x.isBreak ? ' b' : '');
        else if (x.done || (x.isBreak && !isOpen(doc, x))) marks[x.line] = 'ln-done';
        // At its estimate but not checked: not done yet (it asks "done?"), so it stays lit.
      });
    }
    return marks;
  }
  // Focus mode (⇧⌘F, or click the countdown on the running line): everything but the running step, its notes and
  // the lines it sits under fades back. Chosen over zooming in: zoom is saved view state that also decides what
  // Start runs, and it would have to hop to every next block; dimming keeps the page still and the rest one glance away.
  const focusOn = (doc: Doc) => !!c.S.settings.focusMode && runTaskLine(c.run, doc) >= 0 && c.run?.docId === doc.id;
  function focusLit(doc: Doc): Set<number> {
    const L = parseLines(doc.text, doc.kind), f = runTaskLine(c.run, doc), lit = new Set<number>();
    let i = f; for (; i <= L[f]!.end; i++) lit.add(i);
    // Notes and code blocks written right under it. A block's inner lines go with its opening fence, however they're indented.
    const under = (l: PLine) => (l.type === 'note' && l.ind >= L[f]!.ind) || (l.type === 'code' && (l.fence === 'open' ? l.ind >= L[f]!.ind : lit.has(l.at!)));
    for (; i < L.length && under(L[i]!); i++) lit.add(i);
    for (let a = L[f]!.parent; a >= 0; a = L[a]!.parent) lit.add(a);
    return lit;
  }
  // Per line classes for the ledger: done, running, and in focus mode everything off the running branch fades back.
  function lineMarks(doc: Doc): string[] {
    const marks = runMarks(doc);
    // A subline fades with its item.
    parseLines(doc.text, doc.kind).forEach((l) => { if (l.type === 'sub') marks[l.line] = marks[l.at!] === 'ln-done' ? 'ln-done' : ''; });
    if (focusOn(doc)) { const lit = focusLit(doc); parseLines(doc.text, doc.kind).forEach((l) => { if (!lit.has(l.line)) marks[l.line] = `${marks[l.line]} ln-quiet`.trim(); }); }
    return marks;
  }

  // ─── What a branch and a page add up to ───
  // The total shown next to a zoomed branch's name.
  function zoomSummary(doc: Doc, L: PLine[], root: number): string {
    const g = rollup(doc, L).get(root), l = L[root]!, plan = doc.kind === 'plan';
    if (l.type === 'task') return plan ? fmtDur(l.mins!) + (l.count != null ? ` · ${plural(l.count, 'pomodoro')} with breaks` : '') : l.count == null ? `${fmtDur(doc.progress[l.key] || 0)} / ${fmtDur(l.mins!)}` : `${doc.progress[l.key] || 0} / ${l.count} pomodoros`;
    if (!g) return 'no steps yet';
    const extra = g.fover ? ` · ${fmtU(g.fover, g.u, true)} over` : g.fgaps ? ` · ${fmtU(g.fgaps, g.u, true)} spare` : '';
    if (plan) return g.open ? `${fmtDur(planSnapshot(doc, l.key).reduce((a, x) => a + x.mins, 0))} · ${plural(g.openSteps, 'step')}${extra}` : `✓ ${fmtDur(g.size)}`;
    if (!g.f) return 'only breaks';
    const [done, size] = fracU(g);
    return `${done} / ${size}${g.u === 'p' && wholeP(g.fc) && wholeP(g.f) ? ' pomodoros' : ''}${g.open ? extra : ''}`;
  }
  function zoomTitle(d: Doc) {
    if (!d.zoom) return null;
    const L = parseLines(d.text, d.kind), root = L.find((l) => l.type !== 'blank' && l.key === d.zoom); if (!root) return null;
    const crumbs: { title: string; key: LineKey | null }[] = [];
    for (let a = root.parent; a >= 0; a = L[a]!.parent) crumbs.unshift({ title: L[a]!.title, key: L[a]!.key });
    return { title: root.title, summary: zoomSummary(d, L, root.line), crumbs: [{ title: docName(d), key: null }, ...crumbs] };
  }
  // A page in the list (sub, frac) and under its title (headline, doneBy, Start).
  function summary(d: Doc): PageSummary {
    const r = c.run, here = !!r && r.docId === d.id, busy = here && (r.phase === 'ready' || isActive(r)), running = here && r.phase !== 'done', zt = d.zoom ? c.scopeTitle(d, d.zoom) : '';
    const out: PageSummary = { docId: d.id, name: docName(d), kind: d.kind, sub: 'Empty', frac: 0, running, done: false, canStart: false, startLabel: zt ? `Start ${zt}` : 'Start', headline: '', doneBy: '' };
    if (d.kind === 'plan') {
      const all = planSnapshot(d, null), P = planSchedule(d);
      if (running && r.kind === 'plan') { out.frac = Math.min(1, r.index / Math.max(1, r.items.length)); out.sub = `Block ${Math.min(r.index + 1, r.items.length)} of ${r.items.length}`; }
      else if (all.length) out.sub = `${fmtDur(all.reduce((a, x) => a + x.mins, 0))} · ${plural(all.length, 'block')}`;
      out.done = !all.length && parseLines(d.text, 'plan').some((l) => l.type === 'task');
      if (!P.tasks.length) return out;
      out.canStart = !P.live && !(here && r.phase === 'done'); out.doneBy = fmtTime(P.endT);
      out.headline = P.live ? `${fmtDur(Math.ceil((P.endT - c.now()) / 60000))} left` : `${fmtDur(P.total)} · ${plural(P.tasks.length, 'block')}`;
      return out;
    }
    const all = projectStats(d), pomo = c.S.settings.pomo; if (!all.any) return out;
    const whole = (st: { fc: number; f: number }) => wholeP(st.fc) && wholeP(st.f);
    out.frac = all.f ? all.fc / all.f : 0; out.done = !all.open;
    out.sub = `${pageFrac(all).join(' of ')}${whole(all) ? ` pomodoro${Math.round(all.f / pomo) === 1 ? '' : 's'}` : ''}`;
    const st = d.zoom ? projectStats(d, d.zoom) : all; if (!st.any) return out;
    out.headline = `${pageFrac(st).join(' / ')}${whole(st) ? ' pomodoros' : ''} · ${fmtDur(st.fleft)} of focus left`;
    out.canStart = !busy && !!nextTask(d, here ? r!.lastKey : null, d.zoom);
    return out;
  }
  return { find, view, unhide, forgetDone, arrivedDone, settled, lineMarks, zoomTitle, zoomSummary, summary, docById };
}
