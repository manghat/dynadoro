// Links between pages, tags, and plan lines that stand for a project step. Ported from "Links and tags" in web/app.js.
import type { Doc, LineKey, StarterTag } from "./types";
import type { Base, PLine, Task } from "./ctx";
import type { Clock } from "./clock";
import type { Parse } from "./parse";
import type { Rollup } from "./rollup";
import { LINK_SEP_RE, MENTION_RE, TAG_RE, WIKI_RE, plainText, plural, tagHas } from "./text";
import { DEFAULT_SETTINGS } from "./state";

export type Target = { doc: Doc; line: PLine | null; url?: undefined } | { url: string; doc?: undefined; line?: undefined };
interface Suggestion { insert: string; label: string; sub: string; t: string; starter?: boolean }


// [[Page]] opens a page, [[Page › Line]] opens that line (zoomed, like a Dynalist link), [[Line]] a line on the same
// page. Names match ignoring case, tags and spacing. A link to nothing makes the page when you open it.
// Finding a link compares it with every line, so each name is worked out once.
const normMemo = new Map<string, string>();
export function norm(name: string | null | undefined): string {
  const s = String(name || ''); let had = normMemo.get(s);
  if (had == null) { if (normMemo.size > 5000) normMemo.clear(); normMemo.set(s, (had = plainText(s).replace(TAG_RE, '$1').replace(MENTION_RE, '$1').toLowerCase().replace(/\s+/g, ' ').trim())); }
  return had;
}
const linkable = (l: PLine) => l.type !== 'blank' && l.type !== 'q' && l.type !== 'sub' && !!l.title;
// The starter tags from Settings → Tags, cleaned up (a hand-edited settings file can hold anything).
const TAG_NAME_RE = /^\p{L}[\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_-]+)*$/u;
const TAG_COLORS = ['violet', 'rose', 'lime', 'indigo', 'sand', 'stone', 'teal'];
const cleanTagName = (s: unknown) => String(s || '').trim().replace(/^#+/, '').toLowerCase();

export type Links = ReturnType<typeof makeLinks>;
export function makeLinks(c: Base & Parse & Rollup & Clock) {
  const { parseLines, docName, isOpen, stepLeft, isTask } = c;
  function findLine(d: Doc, segs: string[]): PLine | null {
    const L = parseLines(d.text, d.kind), last = norm(segs[segs.length - 1]);
    let p = -1, hit: PLine | undefined;
    for (const s of segs) { const under = p, want = norm(s); hit = L.find((l) => l.parent === under && linkable(l) && norm(l.title) === want); if (!hit) break; p = hit.line; }
    return hit || L.find((l) => linkable(l) && norm(l.title) === last) || null;
  }
  const pageNamed = (name: string) => { const want = norm(name); return c.S.docs.find((d) => norm(docName(d)) === want); };
  function resolveLink(text: string, from?: Doc | null): Target | null {
    const segs = String(text).split(LINK_SEP_RE).map((s) => s.trim()).filter(Boolean);
    if (!segs.length) return null;
    if (/^(?:https?:\/\/|www\.)\S+$/i.test(segs.join(''))) return { url: /^www\./i.test(text) ? 'https://' + text : text };
    const page = pageNamed(segs[0]!);
    if (page) { const l = segs.length > 1 ? findLine(page, segs.slice(1)) : null; return { doc: page, line: l }; }
    for (const d of from ? [from, ...c.S.docs.filter((x) => x !== from)] : c.S.docs) { const l = findLine(d, segs); if (l) return { doc: d, line: l }; }
    return null;
  }
  // The shortest link text that still finds this line: "Line" on the same page, "Page › Line" elsewhere.
  function linkTextFor(d: Doc, l: PLine, from: Doc | null): string {
    const L = parseLines(d.text, d.kind), label = plainText(l.title).replace(TAG_RE, '$1').trim();
    const unique = L.filter((x) => linkable(x) && norm(x.title) === norm(label)).length === 1;
    const path = unique ? [label] : [...l.path.map((p) => plainText(p).replace(TAG_RE, '$1').trim()), label];
    return d === from && !pageNamed(path[0]!) ? path.join(' › ') : [docName(d), ...path].join(' › ');
  }
  // Every tag in use, with how many lines carry it or something nested under it.
  function tagIndex(): [string, number][] {
    const n = new Map<string, number>();
    c.S.docs.forEach((d) => parseLines(d.text, d.kind).forEach((l) => {
      const seen = new Set<string>();
      (l.tags || []).forEach((t) => { const parts = t.split('/'); parts.forEach((_, i) => seen.add(parts.slice(0, i + 1).join('/'))); });
      seen.forEach((t) => n.set(t, (n.get(t) || 0) + 1));
    }));
    return [...n.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }
  function starterTags(): StarterTag[] {
    const raw = Array.isArray(c.S.settings.tags) ? c.S.settings.tags : DEFAULT_SETTINGS.tags, seen = new Set<string>();
    return (raw as Partial<StarterTag>[]).map((x) => x && typeof x === 'object' ? { name: cleanTagName(x.name), hint: String(x.hint || '').trim(), color: TAG_COLORS.includes(x.color || '') ? x.color! : 'violet' } : null)
      .filter((x) => x != null).filter((x) => TAG_NAME_RE.test(x.name) && !seen.has(x.name) && seen.add(x.name));
  }
  const starterOf = (t: string) => starterTags().find((x) => x.name === t) || null;
  // What typing #q offers: tags in use first (the ones that start with q, then the ones that contain it), then the
  // starter tags not used yet, each with its hint, so the set is visible before it's used. Never what's already typed.
  function tagSuggestions(q: string): Suggestion[] {
    const lq = String(q || '').toLowerCase(), used = tagIndex(), inUse = new Set(used.map(([t]) => t));
    const rank = (t: string) => (t.startsWith(lq) ? 0 : 1);
    const mine = used.filter(([t]) => t !== lq && t.includes(lq)).sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([t, n]) => { const s = starterOf(t); return { insert: '#' + t, label: '#' + t, sub: plural(n, 'line') + (s && s.hint ? ` · ${s.hint}` : ''), t }; });
    const starters = starterTags().filter((s) => !inUse.has(s.name) && s.name !== lq && s.name.includes(lq))
      .sort((a, b) => rank(a.name) - rank(b.name))
      .map((s) => ({ insert: '#' + s.name, label: '#' + s.name, sub: s.hint || 'Suggested tag', t: s.name, starter: true }));
    return [...mine, ...starters].slice(0, 8);
  }
  // The lines carrying a tag, page by page.
  function tagged(tag: string): { doc: Doc; lines: PLine[] }[] {
    return c.S.docs.map((d) => ({ doc: d, lines: parseLines(d.text, d.kind).filter((l) => tagHas(l.tags, tag)) })).filter((x) => x.lines.length);
  }
  // Filtering a page by a tag: the lines that carry it stay lit, with the lines they sit under and the lines under them.
  const litLines = (L: PLine[], tag: string) => litFrom(L, L.filter((l) => tagHas(l.tags, tag)));
  function litFrom(L: PLine[], lines: PLine[]): Set<number> {
    const lit = new Set<number>();
    lines.forEach((l) => {
      for (let i = l.line; i <= l.end; i++) lit.add(i);
      for (let a = l.parent; a >= 0; a = L[a]!.parent) lit.add(a);
    });
    return lit;
  }
  // The lines elsewhere that link to this page (or into it).
  function backlinks(d: Doc): { doc: Doc; line: PLine; target: PLine | null }[] {
    const out: { doc: Doc; line: PLine; target: PLine | null }[] = [];
    c.S.docs.forEach((o) => {
      if (o === d || !o.text.includes('[[')) return;
      parseLines(o.text, o.kind).forEach((l) => {
        const raw = o.text.split('\n')[l.line] || '';
        // matchAll works on a copy of the pattern: resolving a link uses WIKI_RE too, which would restart a shared exec loop.
        for (const m of raw.matchAll(WIKI_RE)) { const r = resolveLink(m[1]!, o); if (r?.doc && r.doc === d) { out.push({ doc: o, line: l, target: r.line }); break; } }
      });
    });
    return out;
  }

  // A plan line that opens with a link to a step in a project (`[[Launch › Copy]] - 2p`; tags, a (note) or ` - a date`
  // may follow, other words make it a line of its own) stands for that step: what runs here is logged there, and its check follows. Links to a whole page or a branch only link.
  function linkedStep(planDoc: Doc, name: string): { doc: Doc; line: Task } | null {
    const m = String(name || '').replace(TAG_RE, '$1').replace(MENTION_RE, '$1').trim().match(/^\[\[([^[\]\n]+)\]\](?:\s*\([^()]*\))?(?:\s*[-–—:|]\s.*)?$/);
    const r = m && resolveLink(m[1]!, planDoc);
    return r && r.doc && r.doc.kind === 'project' && r.line && isTask(r.line) ? { doc: r.doc, line: r.line } : null;
  }
  // Time a plan block spent, on its linked step: finished pomodoros for a step in pomodoros, minutes for one in minutes.
  function creditStep(planDoc: Doc | null | undefined, key: LineKey, pomos: number, mins: number) {
    if (!planDoc) return;
    const l = parseLines(planDoc.text, 'plan').find((x) => x.type === 'task' && x.key === key);
    const t = l && !l.isBreak && linkedStep(planDoc, l.name); if (!t) return;
    const add = t.line.count != null ? pomos : mins; if (!add) return;
    t.doc.progress[t.line.key] = Math.round(((t.doc.progress[t.line.key] || 0) + add) * 100) / 100;
  }

  // What `[[` and `#` offer at a place in a line.
  const fitsAll = (words: string[], s: string) => words.every((w) => s.includes(w));
  function wikiItems(d: Doc, q: string, here: number) {
    const nq = norm(q), words = nq.split(' ').filter(Boolean), fits = (s: string) => fitsAll(words, s);
    const pages = c.S.docs.filter((x) => fits(norm(docName(x)))).map((x) => ({ insert: docName(x), label: docName(x), hint: x.kind === 'plan' ? 'Plan' : 'Project', size: '', rank: norm(docName(x)).startsWith(nq) ? 0 : 1 }));
    const lines: typeof pages = [];
    // In a plan the open project steps are offered before you type anything, each with what's left of it.
    const plan = d.kind === 'plan';
    if (words.length || plan) {
      [d, ...c.S.docs.filter((x) => x !== d)].forEach((x) => parseLines(x.text, x.kind).forEach((l) => {
        if (!linkable(l) || l.type === 'comment' || lines.length > 60 || (x === d && l.line === here)) return;
        const label = plainText(l.title).replace(TAG_RE, '$1').trim(); if (!label || !fits(norm(label))) return;
        const step = plan && x.kind === 'project' && isTask(l) && !l.isBreak && isOpen(x, l) ? l : null;
        if (!words.length && !step) return;
        const left = step ? Math.max(1, Math.round((step.count != null ? step.count : step.mins) - (x.progress[l.key] || 0))) : 0;
        lines.push({ insert: linkTextFor(x, l, d), label, hint: [...(step ? [stepLeft(x, step)] : []), [docName(x), ...l.path.map(plainText)].join(' › ')].join(' · '),
          size: step ? `${left}${step.count != null ? 'p' : 'm'}` : '', rank: !words.length ? -1 : (norm(label).startsWith(nq) ? 2 : 3) + (x === d ? 0 : 0.5) });
      }));
    }
    const out = [...pages, ...lines].sort((a, b) => a.rank - b.rank).slice(0, 8);
    if (nq && !pageNamed(q) && !out.some((x) => norm(x.label) === nq)) out.push({ insert: q.trim(), label: `New page “${q.trim()}”`, hint: 'Made when you open the link', size: '', rank: 9 });
    return out;
  }
  // `insert` replaces [from, to) as it is: brackets, a space after a tag and a step's size are already in it.
  function suggest(raw: string, pos: number, docId: string, line = -1) {
    const d = c.docById(docId), before = raw.slice(0, pos), after = raw.slice(pos); if (!d) return null;
    const wiki = before.match(/\[\[([^[\]\n]*)$/);
    if (wiki) {
      const to = after.startsWith(']]') ? pos + 2 : pos, bare = !raw.slice(to).trim();
      // A project step picked into a plan brings its size, unless the line already says more.
      const items = wikiItems(d, wiki[1]!, line).map((x) => ({ insert: `[[${x.insert}]]${x.size && bare ? ` - ${x.size}` : ''}`, label: x.label, hint: x.hint }));
      return items.length ? { from: pos - wiki[0].length, to, items } : null;
    }
    const tag = before.match(/(?:^|[\s(])#(\p{L}[\p{L}\p{N}_/-]*)$/u); if (!tag) return null;
    const items = tagSuggestions(tag[1]!).map((x) => ({ insert: x.insert + (!after || /^\s/.test(after) ? '' : ' '), label: x.label, hint: x.sub, color: starterOf(x.t)?.color }));
    return items.length ? { from: pos - tag[1]!.length - 1, to: pos, items } : null;
  }
  return { findLine, pageNamed, resolveLink, linkTextFor, tagIndex, starterTags, starterOf, tagSuggestions, tagged, litLines, litFrom, backlinks, linkedStep, creditStep, suggest };
}
