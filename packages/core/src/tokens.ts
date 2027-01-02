// The colours of one line, as stretches of its raw text. Ported from "Syntax colour" in web/app.js (hlLine, codeHTML):
// with the shipped class names. Tokens can sit inside each other; the outer one comes first.
//   hl-mk, md-mk       marks to hide until the caret is in the link, bold … around them
//   hl-num             a step's number (bare or with a unit). A bare one gets a faint unit after it, which the editor draws
//   hl-num hl-est      a parent's own number (an estimate); with `over`, its steps add up to more
import type { Kind, Token } from "./types";
import type { PLine } from "./ctx";
import type { Links } from "./links";
import { BREAK_RE, BULLET_RE, MDLINK_RE, MD_BOX_RE, MD_CODE_RE, MD_EMPH, MENTION_RE, SUB_RE, TAG_RE, TAIL_RE, URL_RE, WIKI_RE, DATE_TOK, cutDates, cutHalf, isComment, isQuestion, leadOf, linkSpans, taskMatch } from "./text";

const web = (u: string) => (/^www\./i.test(u) ? "https://" + u : u);
type Span = [from: number, to: number];

export function makeTokens({ resolveLink }: Links) {
  function colour(raw: string, line?: PLine): Token[] {
    const out: Token[] = [];
    const add = (from: number, to: number, cls: string, more?: Partial<Token>) => { if (to > from) out.push({ from, to, cls, ...more }); };

    // Links, web addresses and tags in raw[a, b).
    function decorate(a: number, b: number) {
      const s = raw.slice(a, b), taken: Span[] = [];
      for (const m of s.matchAll(WIKI_RE)) {
        const x = a + m.index, y = x + m[0].length, wiki = m[1]!.trim(); taken.push([x, y]);
        add(x, y, resolveLink(wiki) ? "hl-wiki" : "hl-wiki missing", { wiki }); add(x, x + 2, "hl-mk"); add(y - 2, y, "hl-mk");
      }
      for (const m of s.matchAll(MDLINK_RE)) {
        const x = a + m.index, y = x + m[0].length, mid = x + 1 + m[1]!.length, href = web(m[2]!);
        if (taken.some(([p, q]) => x < q && y > p)) continue;
        taken.push([x, y]);
        add(x, y, "hl-mdl", { href }); add(x, x + 1, "hl-mk"); add(x + 1, mid, "hl-link", { href }); add(mid, y, "hl-mk"); add(mid + 2, y - 1, "hl-url", { href });
      }
      for (const m of s.matchAll(URL_RE)) {
        const x = a + m.index, y = x + m[0].length;
        if (!taken.some(([p, q]) => x < q && y > p)) { taken.push([x, y]); add(x, y, "hl-link", { href: web(m[0]) }); }
      }
      for (const m of s.matchAll(TAG_RE)) add(a + m.index + m[1]!.length, a + m.index + m[0].length, "hl-tag", { tag: m[2]!.toLowerCase() });
      if (s.includes("@")) for (const m of s.matchAll(MENTION_RE)) {
        const x = a + m.index + m[1]!.length, y = a + m.index + m[0].length;
        if (!taken.some(([p, q]) => x < q && y > p)) add(x, y, "hl-mention", { mention: m[2]!.toLowerCase() });
      }
    }
    function marked(cls: string, a: number, b: number, n: number, inner?: () => void) {
      add(a, b, cls); add(a, a + n, "md-mk"); inner?.(); add(b - n, b, "md-mk");
    }
    // Bold, italic, struck: the first one from the left, then inside it, then after it.
    function emph(a: number, b: number) {
      const s = raw.slice(a, b);
      let best: { at: number; len: number; mk: string; cls: string } | null = null;
      for (const [re, mk, cls] of MD_EMPH) { re.lastIndex = 0; const m = re.exec(s); re.lastIndex = 0; if (m && (!best || m.index < best.at)) best = { at: m.index, len: m[0].length, mk, cls }; }
      if (!best) return decorate(a, b);
      const x = a + best.at, y = x + best.len, n = best.mk.length;
      decorate(a, x); marked(`md-tok ${best.cls}`, x, y, n, () => emph(x + n, y - n)); emph(y, b);
    }
    // Links, addresses and code are never searched for emphasis.
    function plain(a: number, b: number) {
      let j = a;
      for (const [x, y] of linkSpans(raw.slice(a, b))) { emph(j, a + x); decorate(a + x, a + y); j = a + y; }
      emph(j, b);
    }
    function inline(a: number, b: number) {
      let i = a;
      for (const m of raw.slice(a, b).matchAll(MD_CODE_RE)) { const x = a + m.index; plain(i, x); i = x + m[0].length; marked("md-tok md-code", x, i, m[1]!.length); }
      plain(i, b);
    }
    // The text from `at` on: a mark at its start, then the rest as a line of its own.
    function read(at: number) {
      let rest = raw.slice(at), end = raw.length; const t = rest.trim();
      if (!t) return;
      const a = at + leadOf(rest).length, body = raw.slice(a);
      if (isQuestion(t)) return add(at, end, "hl-q");
      if (isComment(t)) {
        // `# `…`###### ` is a heading (still never a step); `//` and `#` before a digit or symbol stay quiet comments.
        const h = body.match(/^(#{1,6})(\s+|$)/);
        if (h) { add(a, end, `md-tok md-h md-h${h[1]!.length}`); add(a, a + h[0].length, "md-mk"); return inline(a + h[0].length, end); }
        const sub = line?.type === "sub" && body.match(SUB_RE);
        if (sub) { add(a, end, "md-tok hl-sub"); add(a, a + sub[0].length, "md-mk"); return inline(a + sub[0].length, end); }
        add(at, end, "hl-comment"); return decorate(at, end);
      }
      if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(body)) return add(a, end, "md-tok md-hr");
      const q = body.match(/^>(?:\s|$)/);
      if (q) { add(a, end, "md-tok md-q"); add(a, a + q[0].length, "md-mk"); return inline(a + q[0].length, end); }
      const box = body.match(MD_BOX_RE);
      if (box) {
        const on = box[1] !== " ", x = a + box[0].length;
        add(a, x, on ? "md-box on" : "md-box"); if (on) add(x, end, "hl-done"); return read(x);
      }
      const li = body.match(/^([-*+])(\s+)/) || body.match(/^(\d+[.)])(\s+)/);
      if (li) { add(a, a + li[1]!.length, /\d/.test(li[1]!) ? "md-num" : "md-li"); return read(a + li[0].length); }
      const dm = body.match(/^(✓|✔|\[x\])(\s*)/i);
      if (dm) { const x = a + dm[0].length; add(a, a + dm[1]!.length, "hl-check"); add(x, end, "hl-done"); return read(x); }
      // Dates at the end of a line are chips of their own, after everything the line says.
      const [said, dates] = cutDates(rest);
      if (dates) { for (const d of dates.matchAll(new RegExp(DATE_TOK, "gi"))) { const x = at + said.length + d.index; const y = x + d[0].length; add(x, y, /^!by\b/i.test(d[0].trimStart()) ? "hl-date by" : "hl-date"); add(x, y, "hl-dt"); } rest = said; end = at + said.length; }
      const [front, half] = cutHalf(rest); if (half) { add(at + front.length, end, "hl-note"); inline(at + front.length, end); rest = front; end = at + front.length; }
      const m = taskMatch(rest.replace(BULLET_RE, "").trim()) && rest.match(TAIL_RE);
      if (!m || !m[1]!.trim()) { add(at, end, "hl-note"); return inline(at, end); }
      const brk = BREAK_RE.test(rest), num = at + m[1]!.length, had = out.length + 1;
      add(at, end, brk ? "hl-break" : "hl-task");
      inline(at, num);
      const parts = out.slice(had);
      for (const p of m[1]!.matchAll(/\([^)]*\)/g)) add(at + p.index, at + p.index + p[0].length, "hl-paren");
      const sep = m[1]!.match(/([-–—:|=@])(\s*)$/);
      if (sep) { const x = at + sep.index!; if (!parts.some((p) => p.to > x)) add(x, x + 1, "hl-sep"); }
      const bare = m[2]!.match(/^(\d+(?:\.\d+)?)(\s*)$/), stop = bare ? num + bare[1]!.length : end;
      add(num, stop, "hl-num" + (line?.est ? ` hl-est${line.est === "over" ? " over" : ""}` : ""));
    }
    if (line?.type !== "code") { read(0); return out; }
    // A line in a code block: plain text in the code font, its ``` marks quiet.
    const body = leadOf(raw).length, fence = line.code ? "md-fence beside" : "md-fence", n = line.marks || 0;
    if (line.fence === "body") add(body, raw.length, "md-cl");
    else if (!line.code) add(body, raw.length, fence);
    else {
      const x = line.fence === "open" ? body + n : body, y = line.fence === "close" || line.one ? raw.trimEnd().length - n : raw.length;
      add(body, x, fence); add(x, y, "md-cl"); add(y, raw.length, fence);
    }
    return out;
  }
  // A keystroke changes one line, so the others' colours are remembered. Not a line with a [[link]]: whether that finds
  // anything depends on the other pages. Read-only for callers.
  const memo = new Map<string, Token[]>();
  function tokens(raw: string, _kind: Kind, line?: PLine): Token[] {
    if (raw.includes("[[")) return colour(raw, line);
    const code = line?.type === "code" ? `${line.fence}|${line.one ? 1 : 0}|${line.marks || 0}|${line.code ? 1 : 0}` : line?.type === "sub" ? "sub" : "", key = `${code}|${line?.est || ""}|${raw}`;
    let had = memo.get(key);
    if (!had) { if (memo.size > 5000) memo.clear(); memo.set(key, (had = colour(raw, line))); }
    return had;
  }
  return { tokens };
}
