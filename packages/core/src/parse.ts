// A page's text as lines, steps and branches. Ported from "Parser" and "Outline" in web/app.js.
import type { Kind, LineKey, PomoSeg } from "./types";
import type { Base, Item, PLine, Pin, Range, Task } from "./ctx";
import { BREAK_RE, BULLET_RE, DONE_RE, KEY_SEP, MD_BOX_RE, SUB_RE, TAG_RE, cap, codeFences, cutDates, cutHalf, indentOf, isComment, isQuestion, keyPart, plainText, readDates, tagsOf, taskMatch, unitOf } from "./text";

type Read = Pick<PLine, "type" | "raw" | "ind" | "own" | "name" | "title" | "tags"> & Partial<PLine>;
type Block = Pick<Item, "key" | "line" | "mins" | "isBreak" | "count" | "focus" | "segs" | "lead" | "n0">;

export type Parse = ReturnType<typeof makeParse>;
export function makeParse(c: Base) {
  // n pomodoros back to back: focus, short break, focus … (a long break every `longEvery`, counted from `from`).
  function pomoSegs(n: number, from = 0): PomoSeg[] {
    const { pomo, short, long, longEvery } = c.S.settings, out: PomoSeg[] = [];
    for (let k = 0; k < n; k++) {
      if (k) { const lg = (from + k) % longEvery === 0; out.push({ mins: lg ? long : short, isBreak: true, long: lg }); }
      out.push({ mins: pomo, isBreak: false });
    }
    return out;
  }
  function measure(n: number, u: string | undefined, kind: Kind, brk?: boolean) {
    const unit = unitOf(u, kind, brk);
    if (unit !== 'p') { const mins = Math.round((unit === 'h' ? n * 60 : n) * 100) / 100; return { mins, focus: mins, unit }; }
    const count = Math.max(1, Math.round(n));
    return { count, focus: count * c.S.settings.pomo, mins: pomoSegs(count).reduce((a, s) => a + s.mins, 0), unit };
  }

  // What a line says on its own, wherever it is. Kept per line, so a keystroke reads one line and not the page.
  let lineMemo = new Map<string, Read>(), lineSig = '';
  function readLine(raw: string, kind: Kind): Read {
    const at = kind + raw, had = lineMemo.get(at); if (had) return had;
    const l = readFresh(raw, kind);
    if (lineMemo.size > 4000) lineMemo.clear();
    lineMemo.set(at, l); return l;
  }
  function readFresh(raw: string, kind: Kind): Read {
    const t = raw.trim(), l: Read = { type: 'blank', raw, ind: t ? indentOf(raw) : -1, own: false, name: '', title: '', tags: [] };
    if (!t) return l;
    l.tags = tagsOf(t);
    if (isComment(t)) {
      const h = t.match(/^(#{1,6})(?:\s|$)/);
      return Object.assign(l, { type: 'comment', heading: h ? h[1]!.length : 0, name: t.toLowerCase(), title: plainText(t.replace(/^(#+|\/\/)\s*/, '')) });
    }
    if (isQuestion(t)) return Object.assign(l, { type: 'q', q: t.slice(1).trim().toLowerCase(), name: t.toLowerCase(), title: t });
    // `- [x] ` is checked like `✓ `; `- [ ] ` is a checkbox not ticked yet. Either way the box isn't part of the name.
    const box = t.match(MD_BOX_RE);
    const own = box ? box[1] !== ' ' : DONE_RE.test(t), [line, dates] = cutDates((box ? t.slice(box[0].length) : t.replace(DONE_RE, '').replace(BULLET_RE, '')).trim());
    if (dates) l.dates = readDates(dates);
    // A separator still waiting for its number ("Development - ") isn't part of the name.
    const label = line.replace(/\s+[-–—:|=@]+$/, '') || line;
    Object.assign(l, { own, type: 'note', name: label.toLowerCase(), title: cap(plainText(label)) });
    const m = taskMatch(line);
    if (!m) return l;
    const whole = m[1]!.trim(); let name = whole, note = '';
    // "(note)" at the end is a detail, but not the address of a [label](link).
    const pm = !/\]\([^)]*\)\s*$/.test(name) && name.match(/^(.*?)\s*\((.*)\)\s*$/);
    if (pm) { if (pm[1]!.trim()) { name = pm[1]!.trim(); note = pm[2]!.trim(); } else name = pm[2]!.trim(); }
    // The timer shows a task's name without its tags (#work belongs to the line, not the name).
    const shown = plainText(name).replace(TAG_RE, '$1').replace(/\s+/g, ' ').trim() || plainText(name);
    const isBreak = BREAK_RE.test(cutHalf(line)[0]), size: { mins: number; focus: number; unit: PLine['unit']; count?: number } = measure(parseFloat(m[2]!), m[3], kind, isBreak);
    // A rest block in a project is only a length, even written in pomodoros (as in a plan: planPomos).
    if (isBreak && kind !== 'plan' && size.count != null) { delete size.count; size.focus = 0; }
    if (!(size.mins > 0)) return l;
    return Object.assign(l, { type: 'task', title: cap(shown), note: plainText(note), name: whole.toLowerCase(), isBreak, ...size });
  }

  const parseMemo = new Map<string, PLine[]>();
  // One entry per line: task (a step), group (a parent with steps under it), note, q, comment, code or blank.
  function parseLines(text: string, kind: Kind): PLine[] {
    const st = c.S.settings, sig = `${st.pomo}|${st.short}|${st.long}|${st.longEvery}|`, mk = `${kind}|${sig}${text}`, had = parseMemo.get(mk);
    if (had) return had;
    if (sig !== lineSig) { lineSig = sig; lineMemo = new Map(); }
    const raws = (text || '').split('\n'), fences = codeFences(raws);
    const L = raws.map((raw, i): PLine => {
      const at = { line: i, parent: -1, end: i, depth: 0, kids: 0, done: false, key: '', path: [] };
      const fc = fences[i]; if (!fc) return Object.assign({}, readLine(raw, kind), at);
      // A code block's lines are code: never a step, a tag or a link, and they ride under the fence that opens them.
      const t = raw.trim();
      return { ...at, raw, ind: t ? indentOf(raw) : -1, own: false, type: 'code', fence: fc.role, lang: fc.lang, at: fc.at, one: !!fc.one, marks: fc.n || 0, code: fc.text || '', tags: [], name: t.toLowerCase(), title: fc.role === 'open' ? fc.text || fc.lang || 'code' : t };
    });
    const stack: number[] = [];
    let host = -1; // the item a subline here would belong to
    const under = (l: PLine, p: number, key: string) => {
      const P = L[p]!;
      l.parent = p; l.depth = P.depth + 1; P.kids++; l.done = P.done;
      l.path = [...P.path, P.title]; l.key = P.key + KEY_SEP + key;
      for (let a = p; a >= 0; a = L[a]!.parent) L[a]!.end = l.line;
    };
    L.forEach((l, i) => {
      if (l.type === 'blank') { host = -1; return; }
      // Part of its item: inside its range, but not a child (`kids` stays as it is) and never anyone's parent.
      if (l.type === 'comment' && host >= 0 && l.ind > L[host]!.ind && SUB_RE.test(l.raw.trim())) {
        const P = L[host]!;
        Object.assign(l, { type: 'sub', at: host, parent: host, depth: P.depth + 1, done: P.done, title: plainText(l.raw.trim().replace(SUB_RE, '')), path: [...P.path, P.title], key: P.key + KEY_SEP + '\u0000s' + (i - host) });
        for (let a = host; a >= 0; a = L[a]!.parent) L[a]!.end = i;
        return;
      }
      host = l.type === 'code' ? -1 : i;
      // Inside a code block: a child of its opening fence, whatever its indentation, and never anyone's parent.
      if (l.type === 'code' && l.fence !== 'open') return under(l, l.at!, '\u0000' + (i - l.at!));
      while (stack.length && L[stack[stack.length - 1]!]!.ind >= l.ind) stack.pop();
      const seg = l.type === 'code' ? l.name : keyPart(l.name);
      if (stack.length) under(l, stack[stack.length - 1]!, seg); else l.key = seg;
      l.done = l.done || l.own;
      stack.push(i);
    });
    // A line with a task anywhere under it is a branch: it adds up, the steps under it run.
    L.forEach((l) => { if (l.type === 'task') for (let a = l.parent; a >= 0 && !L[a]!.branch; a = L[a]!.parent) L[a]!.branch = true; });
    L.forEach((l) => {
      if (!l.branch || l.type === 'q') return;
      // A project parent's own number is in its own unit: pomodoros, or minutes (`bmins`) when written in minutes.
      if (l.type === 'task') { l.budget = kind === 'plan' || l.count == null ? l.mins : l.count; l.bmins = kind !== 'plan' && l.count == null; }
      l.type = 'group';
    });
    if (parseMemo.size > 40) parseMemo.clear();
    parseMemo.set(mk, L);
    return L;
  }
  const parse = (text: string, kind: Kind) => parseLines(text, kind).filter((x) => x.type === 'task') as Task[];

  // The lines a branch covers: [from, to, root]. The whole page when key is null; null when the branch is gone.
  function scopeRange(L: PLine[], key?: LineKey | null): Range | null {
    if (!key) return [0, L.length - 1];
    const r = L.findIndex((l) => l.type !== 'blank' && l.key === key);
    // Zoomed into a single step, that step is the whole branch.
    return r < 0 ? null : [L[r]!.type === 'task' ? r : r + 1, L[r]!.end, r];
  }
  const inRange = (rg: Range | null, i: number) => !!rg && i >= rg[0] && i <= rg[1];
  // The branch a line sits in (its parent), for questions and nudges.
  const parentKey = (L: PLine[], l: PLine) => (l.parent >= 0 ? L[l.parent]!.key : null);
  function locate(items: { key: LineKey }[], key: LineKey | null, hint: number): number {
    let best = -1, dist = Infinity;
    items.forEach((x, i) => { if (x.key === key && Math.abs(i - hint) < dist) { best = i; dist = Math.abs(i - hint); } });
    return best >= 0 ? best : Math.max(0, Math.min(hint, items.length - 1));
  }
  // A plan line in pomodoros (`Proposal - 2p`) runs real pomodoros: its block is focus, break, focus (`segs`), and
  // its `mins` include those breaks. Long breaks come every `longEvery` pomodoros, counted across the run.
  // A break line written in pomodoros (`walk - 1p`) is only a length.
  // Pomodoro lines back to back in the run (`A - 1p`, `B - 1p`; Decided 7) get the break between them too. It belongs to
  // neither line's text: it's the first part of the second line's block (`lead`, its minutes in `x.lead`), so the
  // first line ends (and asks) when its focus does, and the second line's start time is when its focus starts.
  // Only what runs is in `items`: a checked line between two others isn't there, so they're back to back.
  // A live run remembers what came before its block (`pin`: how many pomodoros, and whether a break opens it). Checking
  // off the line before it takes that line out of `items`, and must not take the break, or shift the parts, with it.
  function planPomos<T extends Block>(items: T[], pin?: Pin | null): T[] {
    const { short, long, longEvery } = c.S.settings, at = pin && items.some((x) => x.key === pin.key) ? locate(items, pin.key, pin.index) : -1;
    let n = 0, prev = false;
    items.forEach((x, i) => {
      if (i === at) { n = pin!.n; prev = pin!.lead; }
      x.lead = 0; x.n0 = n;
      if (x.count == null || x.isBreak) { delete x.count; x.focus = x.isBreak ? 0 : x.mins; prev = false; return; }
      x.segs = pomoSegs(x.count, n);
      if (prev) { const lg = n % longEvery === 0; x.segs.unshift({ mins: lg ? long : short, isBreak: true, long: lg, lead: true }); x.lead = x.segs[0]!.mins; }
      n += x.count; prev = true;
      x.mins = x.segs.reduce((a, sg) => a + sg.mins, 0);
    });
    return items;
  }
  return { pomoSegs, measure, parseLines, parse, scopeRange, inRange, parentKey, locate, planPomos };
}
