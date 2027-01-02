// A page as a Markdown file and back (docs/ARCHITECTURE.md "Pages on disk"). Ported from "Markdown" in web/app.js.
import type { Doc, Kind, Took } from "./types";
import { BULLET_RE, DONE_RE, FENCE_ONE_RE, FENCE_RE, MD_BOX_RE, SUB_RE, codeFences, isComment, isQuestion, leadOf, realDay, taskMatch } from "./text";

// A page as a Markdown file (docs/ARCHITECTURE.md "Pages on disk"): YAML front matter for what isn't text,
// then the text written as a list. Reading strips exactly what writing added, so the round trip is exact.
const MD_FORMAT = 1;
const MD_KEEP = /^(?:\d+[.)]|•)\s/; // already a list item: written as is
// One line of a Dynadoro file back to page text.
function mdReadLine(line: string): string {
  const ws = leadOf(line), c = line.slice(ws.length);
  if (/^[-*] \[[xX]\] /.test(c)) return ws + '✓ ' + c.slice(6);
  if (/^[-*] \[ \] /.test(c)) return ws + c.slice(6);
  if (/^[-*+] /.test(c)) return ws + c.slice(2);
  return line;
}
const isOpenTask = (c: string) => !isComment(c) && !isQuestion(c) && !DONE_RE.test(c) && !!taskMatch(c.replace(BULLET_RE, '').trim());
// One line of page text as Markdown. Falls back to the `+ ` escape whenever the nicer form wouldn't read back exactly.
function mdWriteLine(raw: string): string {
  const ws = leadOf(raw), c = raw.slice(ws.length);
  if (!c.trim()) return raw;
  let out;
  if (!ws && isComment(c) && c[0] === '#') out = raw; // a comment at the left edge reads as a heading elsewhere
  else if (ws && SUB_RE.test(c)) out = raw; // a subline is its item's continuation line
  else if (c.startsWith('✓ ')) out = `${ws}- [x] ${c.slice(2)}`;
  else if (MD_KEEP.test(c)) out = raw;
  else if (MD_BOX_RE.test(c)) out = `${ws}- ${c}`; // a checkbox typed in the text keeps its own box
  else if (isOpenTask(c)) out = `${ws}- [ ] ${c}`;
  else out = `${ws}- ${c}`;
  return mdReadLine(out) === raw ? out : `${ws}+ ${c}`;
}
// A code block is written as a real fence, so it reads as code in any Markdown app: at the left edge exactly as it is;
// under a line, as a list item's fence (`- ```js`, its lines two spaces further in). The rest goes line by line. If the
// file wouldn't read back exactly, the whole page is written line by line instead, as before code blocks.
// A block with text beside its marks goes line by line too (a real fence would hide that text in other apps).
export function textToBody(text: string): string {
  const raws = text.split('\n'), F = codeFences(raws), out: string[] = [];
  for (let i = 0; i < raws.length; i++) {
    const f = F[i];
    if (!f || f.role !== 'open' || f.loose) { out.push(mdWriteLine(raws[i]!)); continue; }
    const ws = leadOf(raws[i]!);
    let j = i; while (F[j + 1]?.at === i) j++;
    const block = raws.slice(i, j + 1);
    if (!ws) out.push(...block);
    else if (block.slice(1).every((r) => !r.trim() || r.startsWith(ws))) out.push(`${ws}- ${raws[i]!.slice(ws.length)}`, ...block.slice(1).map((r) => (r.trim() ? `${ws}  ${r.slice(ws.length)}` : r)));
    else out.push(...block.map(mdWriteLine));
    i = j;
  }
  const body = out.join('\n') + '\n';
  return bodyToText(body) === text ? body : text.split('\n').map(mdWriteLine).join('\n') + '\n';
}
export function bodyToText(body: string): string {
  const ls = body.replace(/\n$/, '').split('\n'), out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i]!.match(/^([ \t]*)(- )?((`{3,}|~{3,}).*)$/);
    // A fence at the left edge (no `- `), or a list item's fence: find its closing line, written the same way.
    const ws = m ? m[1]! : '', item = m && !!m[2], pre = item ? ws + '  ' : '';
    if (m && (item ? true : !ws) && FENCE_RE.test(m[3]!.trim())) {
      const ch = m[4]![0], n = m[4]!.length, close = new RegExp(`^\\${ch}{${n},}$`);
      let j = i + 1, ok = false;
      for (; j < ls.length; j++) {
        const r = ls[j]!;
        if (r.trim() && !r.startsWith(pre)) break;
        // (A body written line by line never has a line that is only a fence, so it can't be mistaken for one.)
        if (close.test(r.trim())) { ok = true; break; }
      }
      if (ok) {
        out.push(item ? ws + m[3] : ls[i]!);
        for (let k = i + 1; k <= j; k++) out.push(item && ls[k]!.trim() ? ws + ls[k]!.slice(pre.length) : ls[k]!);
        i = j; continue;
      }
    }
    out.push(mdReadLine(ls[i]!));
  }
  return out.join('\n');
}
// Markdown that Dynadoro didn't write: headings become parents, list markers go, checkboxes become ✓.
export function foreignToText(body: string): string {
  const out: string[] = [], heads: number[] = [];
  let fence: string | null = null;
  body.replace(/\n$/, '').split('\n').forEach((raw) => {
    const pad = ' '.repeat(heads.length * 2);
    if (fence) { out.push(raw ? pad + raw : raw); const t = raw.trim(); if (t.startsWith(fence) || (fence === '```' && t.endsWith(fence))) fence = null; return; }
    const f = raw.match(/^\s*(```|~~~)/);
    if (f) { if (!FENCE_ONE_RE.test(raw.trim())) fence = f[1]!; out.push(pad + raw); return; }
    const h = raw.match(/^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/);
    if (h && h[2]) {
      while (heads.length && heads[heads.length - 1]! >= h[1]!.length) heads.pop();
      out.push(' '.repeat(heads.length * 2) + h[2]); heads.push(h[1]!.length); return;
    }
    if (!raw.trim()) { out.push(''); return; }
    const ws = leadOf(raw); let c = raw.slice(ws.length);
    if (/^[-*+] \[[xX]\](?:\s|$)/.test(c)) c = '✓ ' + c.slice(6);
    else if (/^[-*+] \[ \](?:\s|$)/.test(c)) c = c.slice(6);
    else if (/^[-*+]\s/.test(c)) c = c.slice(2);
    out.push(pad + ws + c);
  });
  return out.join('\n');
}
const PLANISH = /\b(today|tomorrow|tonight|day|daily|plan|schedule|agenda|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
// A file without front matter: a plan if it looks like one (a day-ish name, or mostly minute-sized numbers).
function guessKind(name: string, text: string): Kind {
  if (PLANISH.test(name || '')) return 'plan';
  const ms = text.split('\n').map((l) => taskMatch(l.trim().replace(DONE_RE, '').replace(BULLET_RE, '').trim())).filter((m) => m != null);
  const minutey = ms.filter((m) => /^(m|h)/i.test(m[3] || '') || (!m[3] && parseFloat(m[2]!) >= 10)).length;
  return ms.length && minutey * 2 > ms.length ? 'plan' : 'project';
}

// Front matter: a small YAML subset, written plainly and read forgivingly.
const YAML_WORD = /^(?:true|false|yes|no|on|off|null|y|n)$/i;
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for
const yamlStr = (s: string) => (s = String(s), /^[A-Za-z_\u00C0-\uFFFF][^:#"'\\{}[\],&*!|>%@`\t\u0000-\u001f]*$/.test(s) && s === s.trim() && !YAML_WORD.test(s) ? s : JSON.stringify(s));
function yScalar(v?: string): string | null {
  v = (v || '').trim();
  let m;
  if ((m = v.match(/^"((?:[^"\\]|\\.)*)"/))) { try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]!; } }
  if ((m = v.match(/^'((?:[^']|'')*)'/))) return m[1]!.replace(/''/g, "'");
  v = v.replace(/\s+#.*$/, '').trim();
  return v === '' || v === '~' || v === 'null' ? null : v;
}
const yKey = (k: string): string => { k = k.trim(); return /^["']/.test(k) ? yScalar(k) ?? "" : k; };
const KEY_LINE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"][^:]*?)\s*:(?:\s+(.*))?\s*$/;
interface Front { tempo?: string | null; id?: string | null; kind?: string | null; name?: string | null; created?: string | null; zoom?: string | null; progress?: Record<string, number>; took?: Record<string, Took>; folded?: string[] }
// Returns { fields, extra }: the keys Dynadoro knows, and every other line kept verbatim.
function readFront(lines: string[]): { fields: Front; extra: string[] } {
  const KNOWN = ['tempo', 'id', 'kind', 'name', 'created', 'zoom', 'progress', 'folded', 'took'];
  const fields: Front = {}, extra: string[] = [], blocks: { head: string; kids: string[] }[] = [];
  lines.forEach((ln) => {
    if (/^[^\s#-]/.test(ln) || /^-[^\s]/.test(ln)) blocks.push({ head: ln, kids: [] });
    else if (blocks.length) blocks[blocks.length - 1]!.kids.push(ln);
    else extra.push(ln);
  });
  blocks.forEach(({ head, kids }) => {
    const m = head.match(KEY_LINE), key = m && yKey(m[1]!);
    if (!m || !key || !KNOWN.includes(key)) { extra.push(head, ...kids); return; }
    const val = (m[2] || '').trim();
    if (key === 'progress') {
      const p: Record<string, number> = {};
      kids.forEach((k) => { const km = k.trim().match(KEY_LINE); if (km) { const n = parseFloat(yScalar(km[2]) ?? ""); if (isFinite(n)) p[yKey(km[1]!)] = n; } });
      fields.progress = p;
    } else if (key === 'took') {
      // A plan line's real time from its last run: `"key": [mins, planned]`.
      const t: Record<string, Took> = {};
      kids.forEach((k) => { const km = k.trim().match(KEY_LINE), v = km && (km[2] || '').match(/^\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]/); if (km && v && isFinite(+v[1]!) && isFinite(+v[2]!)) t[yKey(km[1]!)] = { mins: +v[1]!, planned: +v[2]! }; });
      fields.took = t;
    } else if (key === 'folded') {
      fields.folded = kids.map((k) => k.match(/^\s*-\s+(.*)$/)).filter((x) => x != null).map((x) => yScalar(x[1])).filter((x): x is string => typeof x === 'string' && !!x);
    } else (fields as Record<string, unknown>)[key] = yScalar(val);
  });
  return { fields, extra };
}
// A project's own due date: a `due: 2027-02-01` line among the page's other details (`meta`), not a field of its own.
// Copies of the app from before dates write those lines back as they were, but drop a page field they don't know.
const dueLine = (ln: string) => { const m = ln.match(KEY_LINE); return !!m && yKey(m[1]!) === 'due'; };
export function pageDue(d: Pick<Doc, "meta">): string | null {
  for (const ln of d.meta || []) {
    const m = dueLine(ln) && (yScalar(ln.match(KEY_LINE)![2]) || '').match(/^(\d{4}-\d\d-\d\d)(?:[T ]|$)/);
    if (m && realDay(m[1]!)) return m[1]!;
  }
  return null;
}
// The page's details with this due date in them (null: none). Every other line stays as it was.
export function withDue(meta: string[], day: string | null): string[] {
  const out: string[] = []; let put = !day, gone = false;
  (meta || []).forEach((ln) => {
    if (dueLine(ln)) { gone = true; if (!put) { out.push(`due: ${day}`); put = true; } }
    else if (!(gone && /^(?:\s+[^\s#]|-\s)/.test(ln))) { gone = false; out.push(ln); } // what belonged to the old one goes with it
  });
  return put ? out : [...out, `due: ${day}`];
}

const PAGE_EXT = /\.(md|markdown|txt)$/i;
// A page's file name (without .md): its name, safe for the file system.
export function stemFor(doc: Pick<Doc, "name" | "kind">): string {
  // oxlint-disable-next-line no-control-regex -- control characters are what it looks for
  let s = (doc.name || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[/:]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  // At most 80 characters and 200 bytes (file names top out at 255 bytes, and a " 12.md" may follow).
  let chars = [...s].slice(0, 80);
  while (chars.length && new TextEncoder().encode(chars.join('')).length > 200) chars.pop();
  s = chars.join('').trim();
  return s || (doc.kind === 'plan' ? 'Untitled plan' : 'Untitled project');
}
const stemOf = (file: string) => (file || '').replace(/^.*\//, '').replace(PAGE_EXT, '');
// Does this file name belong to a page called `stem` ("Name.md", or "Name 2.md" when the name was taken)?
export const fitsStem = (file: string, stem: string) => { const s = stemOf(file); return s === stem || (s.startsWith(stem + ' ') && /^ \d+$/.test(s.slice(stem.length))); };

// Took times worth writing (finite numbers), in a fixed order.
const tookList = (d: { took?: Record<string, Took> }) => Object.entries(d.took || {}).filter(([, e]) => e && isFinite(e.mins) && isFinite(e.planned));
export function toMarkdown(doc: Doc, file?: string): string {
  file = file || stemFor(doc) + '.md';
  const fm = ['---', `tempo: ${MD_FORMAT}`, `id: ${yamlStr(doc.id)}`, `kind: ${doc.kind}`];
  if (stemOf(file) !== doc.name) fm.push(`name: ${yamlStr(doc.name || '')}`);
  if (doc.created != null && isFinite(doc.created)) fm.push(`created: ${new Date(doc.created).toISOString()}`);
  const prog = Object.entries(doc.progress || {}).filter(([, n]) => typeof n === 'number' && isFinite(n));
  if (prog.length) fm.push('progress:', ...prog.map(([k, n]) => `  ${yamlStr(k)}: ${n}`));
  const took = tookList(doc);
  if (took.length) fm.push('took:', ...took.map(([k, e]) => `  ${yamlStr(k)}: [${e.mins}, ${e.planned}]`));
  const folds = Object.keys(doc.folded || {}).filter((k) => doc.folded[k]);
  if (folds.length) fm.push('folded:', ...folds.map((k) => `  - ${yamlStr(k)}`));
  if (doc.zoom) fm.push(`zoom: ${yamlStr(doc.zoom)}`);
  fm.push(...(doc.meta || []), '---');
  return fm.join('\n') + '\n' + textToBody(doc.text || '');
}
export type MarkdownPage = Pick<Doc, "kind" | "name" | "text" | "progress" | "took" | "folded" | "zoom" | "created" | "meta"> & { tempo: boolean; id: string | null };
// A file's text as page fields. `tempo` says whether Dynadoro wrote it (then the body is read exactly).
export function fromMarkdown(md: string, file: string): MarkdownPage {
  md = String(md || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = md.split('\n');
  let fields: Front = {}, extra: string[] = [], body = md, has = false;
  if (/^---[ \t]*$/.test(lines[0]!)) {
    const j = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l));
    if (j > 0) { ({ fields, extra } = readFront(lines.slice(1, j))); body = lines.slice(j + 1).join('\n'); has = true; }
  }
  const tempo = has && fields.tempo != null;
  const stem = stemOf(file);
  const text = tempo ? bodyToText(body) : foreignToText(body);
  const kind = fields.kind === 'plan' || fields.kind === 'project' ? fields.kind : guessKind(typeof fields.name === 'string' ? fields.name : stem, text);
  let name = stem;
  if (typeof fields.name === 'string' && (!file || fitsStem(file, stemFor({ name: fields.name, kind })))) name = fields.name;
  const progress = fields.progress || {}, took = fields.took || {}, folded: Record<string, boolean> = {};
  (fields.folded || []).forEach((k) => { folded[k] = true; });
  const t = fields.created != null ? (isNaN(+fields.created) ? Date.parse(fields.created) : +fields.created) : NaN;
  return { tempo, id: typeof fields.id === 'string' && fields.id ? fields.id : null, kind, name, text, progress, took, folded,
    zoom: typeof fields.zoom === 'string' && fields.zoom ? fields.zoom : null, created: isFinite(t) ? t : null, meta: extra };
}
// Equal as far as a file can tell (used to verify the migration and the round-trip test).
export const pageKey = (d: Partial<Doc> | MarkdownPage) => JSON.stringify([d.id, d.kind, d.name || '', d.text, d.created == null ? null : d.created,
  Object.entries(d.progress || {}).filter(([, n]) => typeof n === 'number' && isFinite(n)),
  Object.keys(d.folded || {}).filter((k) => d.folded![k]), d.zoom || null, tookList(d)]);
export const samePage = (a: Partial<Doc> | MarkdownPage, b: Partial<Doc> | MarkdownPage) => pageKey(a) === pageKey(b);
