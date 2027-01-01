// The page half against the shipped app: random pages, the same answers. A failure names its seed.
import { afterAll, beforeAll, expect, test } from "vitest";
import { assemble, coreOf, type Assembled } from "../src/index";
import type { PLine } from "../src/ctx";
import type { Doc } from "../src/types";
import { draw, shipped } from "./draw";
import { page, pageText, rng, type Rand } from "./gen";
import { loadOracle, type Oracle } from "./oracle";

const NOW = Date.UTC(2026, 11, 1, 9, 0, 0), RUNS = Number(process.env.RUNS || 2000), FIRST = Number(process.env.SEED || 1);
let o: Oracle, c: Assembled;
beforeAll(() => { o = loadOracle(null, NOW); c = assemble(JSON.parse(JSON.stringify(o.T.state())), { now: () => NOW }); });
afterAll(() => o.close());

const plain = (x: unknown): any => (x === undefined ? undefined : JSON.parse(JSON.stringify(x, (_, v) => (/Map|Set/.test(Object.prototype.toString.call(v)) ? [...v] : v))));
const each = (fn: (r: Rand) => void) => { for (let s = FIRST; s < FIRST + RUNS; s++) { try { fn(rng(s)); } catch (e) { (e as Error).message = `seed ${s}: ${(e as Error).message}`; throw e; } } };

/** The same three pages in both apps: a random one, a project "Launch" and a plan "Today". */
function pages(r: Rand): [Doc, Doc][] {
  const docs = [page(r, "x"), page(r, "launch", "project", "Launch", 8), page(r, "today", "plan", "Today", 8)];
  for (const d of docs) for (const l of c.parseLines(d.text, d.kind)) {
    if (l.type === "task" && r.chance(0.35)) d.progress[l.key] = l.count != null ? r.int(l.count + 2) : r.int((l.mins || 0) + 5);
    if (l.kids && r.chance(0.2)) d.folded[l.key] = true;
    if (l.type === "task" && l.done && r.chance(0.3)) d.took[l.key] = { mins: r.int(60), planned: l.mins! };
    if (l.type !== "blank" && !d.zoom && r.chance(0.02)) d.zoom = l.key;
  }
  const settings = { pomo: r.pick([25, 25, 50]), hideDone: false };
  const S = o.T.state(); S.docs = plain(docs); S.current = "x"; S.run = null; Object.assign(S.settings, settings);
  c.S.docs = plain(docs); c.S.current = "x"; c.S.run = null; Object.assign(c.S.settings, settings);
  return c.S.docs.map((d, i) => [d, S.docs[i]]);
}
// The contract fills in every field; the shipped app leaves some out where they'd be empty.
const line = (l: any) => { const { kids, raw: _, error: __, ...rest } = plain(l); return Object.fromEntries(Object.entries({ ...rest, kids: !!kids }).filter(([, v]) => v !== "" && !(Array.isArray(v) && !v.length))); };

test("lines and roll-up", () => each((r) => {
  for (const [d, was] of pages(r)) {
    const L = c.parseLines(d.text, d.kind), W = o.T.parseLines(was.text, was.kind);
    expect(L.map(line), d.text).toEqual(plain(W).map(line));
    expect(plain(c.rollup(d, L)), d.text).toEqual(plain(o.T.rollup(was, W)));
    expect(plain(c.budgetMarks(d, L)), d.text).toEqual(plain(o.T.budgetMarks(was, W)));
    if (d.kind === "project") expect(plain(c.projectStats(d)), d.text).toEqual(plain(o.T.projectStats(was)));
    else expect(plain(c.planSnapshot(d, d.zoom)), d.text).toEqual(plain(o.T.planSnapshot(was, was.zoom)));
  }
}), 120_000);

test("rows and marks", () => each((r) => {
  for (const [d, was] of pages(r)) {
    const mine = c.rows(d), theirs = o.T.ledgerRows(was);
    for (let i = 0; i < d.text.split("\n").length; i++) {
      // The shipped chip is `a-when`; ours is a part of its own.
      const w = shipped(theirs[i], d.id); if (w) w.html = w.html.replace(/<button class="a-when" data-goto="([^:"]*):(\d+)"[^>]*>(.*?)<\/button>/, "<goto $1 $2>$3</goto>");
      expect(draw(mine[i], d.kind === "plan", d.id), `line ${i} of\n${d.text}`).toEqual(w);
    }
    expect(c.lineMarks(d).map((m) => m || ""), d.text).toEqual(Array.from({ length: d.text.split("\n").length }, (_, i) => o.T.lineMarks(was)[i] || ""));
  }
}), 120_000);

/** Which classes colour each character. */
function painted(html: string) {
  const out: string[] = [], open: string[] = [];
  for (const m of html.matchAll(/<span([^>]*)>|<\/span>|<[^>]*>|&(?:amp|lt|gt|quot|#39);|[\s\S]/g)) {
    if (m[0].startsWith("<span")) open.push(/class="([^"]*)"/.exec(m[1]!)?.[1] || "");
    else if (m[0] === "</span>") open.pop();
    else if (!/^<./.test(m[0])) out.push(open.flatMap((x) => x.split(" ")).filter(Boolean).sort().join(" "));
  }
  return out;
}
test("colours", () => each((r) => {
  for (const [d, was] of pages(r)) {
    const L = c.parseLines(d.text, d.kind), est = c.budgetMarks(d, L), W = o.T.parseLines(was.text, was.kind);
    d.text.split("\n").forEach((raw, i) => {
      if (L[i]!.type === "code" || /\([^)]*[[*_`~h(]/.test(raw)) return; // code has no hook; the shipped spans can overlap in brackets
      const l = { ...L[i]!, est: L[i]!.type === "group" ? est[i] : undefined } as PLine, on: string[][] = Array.from({ length: raw.length }, () => []);
      for (const t of c.tokens(raw, d.kind, l)) for (let k = t.from; k < t.to; k++) on[k]!.push(...t.cls.split(" "));
      const want = painted(W[i].type === "sub" ? o.T.hlSub(raw) : o.T.hlLine(raw, was.kind, W[i].type === "group" ? est[i] : undefined));
      if (want.length === raw.length) expect(on.map((x) => x.sort().join(" ")), raw).toEqual(want);
    });
  }
}), 120_000);

test("checking, moving, dropping and editing carry everything along", () => each((r) => {
  const [[d, was]] = pages(r) as [[Doc, Doc]], n = d.text.split("\n").length, i = r.int(n), dir = r.pick([-1, 1] as const);
  const lines = r.chance(0.3) ? [i, r.int(n)] : [i], at = r.int(n + 1), depth = r.int(4), k = d.kind;
  expect(plain(c.toggleChecks(d.text, k, lines))).toEqual(plain(o.T.toggleChecks(d.text, k, lines)));
  expect(plain(c.moveBlock(d.text, k, i, dir, 0, n - 1))).toEqual(plain(o.T.moveBlock(d.text, k, i, dir, 0, n - 1)));
  expect(plain(c.dropDepths(d.text, k, lines, at))).toEqual(plain(o.T.dropDepths(d.text, k, lines, at)));
  expect(plain(c.dropBlock(d.text, k, lines, at, depth))).toEqual(plain(o.T.dropBlock(d.text, k, lines, at, depth)));
  const to = d.text.split("\n"); if (r.chance(0.7)) to.splice(r.int(n), r.int(3), pageText(r, 2)); else to[i] = c.toggleChecks(d.text, k, [i])?.text.split("\n")[i] ?? "";
  c.onDocText(d, to.join("\n")); o.T.onDocText(was, to.join("\n"));
  const kept = (x: any) => x.docs.map((y: any) => [y.text, y.progress, y.folded, y.took, y.zoom]);
  expect(plain(kept(c.S))).toEqual(plain(kept(o.T.state())));
}), 120_000);

test("a line cut out to share is that line and what's under it, and nothing else", () => each((r) => {
  for (const [d, was] of pages(r)) {
    const L = c.parseLines(d.text, d.kind), lines = d.text.split("\n");
    for (let i = -1; i <= lines.length; i++) {
      const b = c.branchPage(d, i); expect(plain(b)).toEqual(plain(o.T.branchPage(was, i)));
      if (!b) continue;
      expect(Object.keys(b).sort()).toEqual(["kind", "name", "text"]);
      expect(b.text.split("\n").map((x) => x.trim())).toEqual(lines.slice(i, L[i]!.end! + 1).map((x) => x.trim()));
    }
  }
}), 120_000);

test("page lists, zoom headings, search, tags and links", () => each((r) => {
  for (const [d, was] of pages(r)) {
    const L = c.parseLines(d.text, d.kind), W = o.T.parseLines(was.text, was.kind);
    L.forEach((l, i) => { if (l.type === "group" || l.type === "task") expect(c.zoomSummary(d, L, i), d.text).toBe(o.strip(o.T.zoomSummary(was, W, i))); });
    for (const q of ["Launch", "launch › copy", "Copy", "Nope"]) { const a = c.resolveLink(q, d), b = o.T.resolveLink(q, was); expect(a && [a.doc?.id, a.line?.line], q).toEqual(b && [b.doc?.id, b.line?.line]); }
    expect(plain(c.backlinks(d).map((x) => [x.doc.id, x.line.line, x.target?.line]))).toEqual(plain(o.T.backlinks(was).map((x: any) => [x.doc.id, x.line.line, x.target?.line])));
    expect([...c.litLines(L, "deep")].sort()).toEqual([...o.T.litLines(W, "deep")].sort());
  }
  expect(plain(c.tagIndex())).toEqual(plain(o.T.tagIndex()));
  for (const q of ["", "d", "w"]) expect(plain(c.tagSuggestions(q))).toEqual(plain(o.T.tagSuggestions(q)));
  expect([...c.plannedSteps().keys()]).toEqual([...o.T.plannedSteps().keys()]);
  const [[d, was]] = pages(r) as [[Doc, Doc]], n = r.int(d.text.split("\n").length), list = r.int(3) - 1;
  c.S.settings.planFor = [{ name: "Today" }, { name: "Later" }]; o.T.state().settings.planFor = plain(c.S.settings.planFor);
  c.planFor(d.id, n, list); o.T.planFor(was.id, n, list);
  const kept = (x: any) => plain(x.docs.map((y: any) => [y.name, y.kind, y.text, y.progress]));
  expect(kept(c.S), `line ${n} to list ${list}`).toEqual(kept(o.T.state()));
}), 120_000);

test("what folds, zoom and hide done leave on the page", () => each((r) => {
  const [[d]] = pages(r) as [[Doc, Doc]], hide = r.chance(0.5), S = o.T.state();
  // The shipped editor keeps lines done just now for a moment; a first look hides them at once. A new id is a first look.
  d.id = S.docs[0].id = S.current = c.S.current = `v${r.next()}`;
  c.S.settings.hideDone = S.settings.hideDone = hide; o.T.renderAll();
  const v = c.view(d), ed = o.T.editors.find(Boolean);
  expect(v.hidden.flatMap((h, i) => (h ? [] : [i])), `hide done ${hide}, zoom ${d.zoom}\n${d.text}`).toEqual(plain(ed.view.vis));
}), 120_000);

// ─── Hide done, and an edit that arrives from another device: what was hidden stays hidden ───
/** The same page in both apps, seen a while ago; then `after` arrives. Which lines show, at once and once it has settled. */
function arriving(kind: "plan" | "project", before: string, after: string, open = true) {
  let now = NOW; const id = `a${Math.random()}`, doc = { id, kind, name: "P", text: before, progress: {}, took: {}, folded: {}, zoom: null, created: 0, file: null, meta: [] } as unknown as Doc, other = { ...plain(doc), id: `${id}o`, name: "O", text: "x" };
  const mine = assemble(null, { now: () => now }), core = coreOf(mine), S = o.T.state(), clock = (t: number) => { now = t; o.setNow(t); };
  mine.S.docs = plain([doc, other]); S.docs = plain([doc, other]); mine.S.current = S.current = id; S.run = null; mine.S.settings.hideDone = S.settings.hideDone = true;
  const look = () => { o.T.renderAll(); const old = plain(o.T.editors.find(Boolean).view.vis), v = core.view(core.doc(id)!).hidden.flatMap((h, i) => (h ? [] : [i])); expect(v, after).toEqual(old); return v; };
  clock(NOW); look(); clock(NOW + 60e3); const first = look();
  if (!open) { S.current = other.id; o.T.renderAll(); }
  core.replace(() => { core.dispatch({ do: "text", docId: id, text: after }); }, "sync"); o.T.syncHost.applyPage(id, { ...o.T.syncHost.page(id), text: after });
  if (!open) { clock(NOW + 90e3); S.current = id; }
  const L = after.split("\n"), at = look().map((i) => L[i]!.trim()); clock(NOW + 120e3); o.T.editors.find(Boolean).reproject(false); const later = look().map((i) => L[i]!.trim()); clock(NOW);
  return { first: first.length, flashed: at.filter((l) => !later.includes(l)) };
}
const HID = "Launch\n\t✓ one\n\t✓ two\n\t✓ three\n\topen step\nOther\n\t✓ four\n\tlast";
test.each([
  ["a parent renamed", HID.replace("Launch", "Launch it")],
  ["both parents renamed", HID.replace("Launch", "Launch it").replace("Other", "Others")],
  ["a parent renamed and a line added", `${HID.replace("Launch", "Launch it")}\nnew`],
  ["a done line reworded", HID.replace("two", "twoo")],
  ["done lines moved under another parent", "Launch\n\topen step\nOther\n\t✓ four\n\t✓ one\n\t✓ two\n\t✓ three\n\tlast"],
  ["lines that were done before they got here", `${HID}\n\t✓ five\n\t✓ six`],
])("hide done: %s elsewhere brings nothing back", (_, after) => { expect(arriving("project", HID, after).flashed).toEqual([]); });
test("hide done: a line checked elsewhere shows its check for a moment, alone", () => {
  expect(arriving("project", HID, HID.replace("Launch", "Launch it").replace("open step", "✓ open step")).flashed).toEqual(expect.arrayContaining(["✓ open step"]));
  expect(arriving("project", HID, HID.replace("\tlast", "\t✓ last")).flashed).not.toContain("✓ four");
  expect(arriving("project", HID, HID.replace("open step", "open step\n\tb").replace("last", "✓ last"), false).flashed, "on a page that wasn't open").toEqual([]);
});
test("hide done: whatever is reworded elsewhere, only a line that was open shows before it goes", () => { for (let s = FIRST; s < FIRST + Math.min(RUNS, 300); s++) {
  const r = rng(s), d = page(r, "h"), L = d.text.split("\n"), n = r.int(L.length); if (!L[n]!.trim()) continue;
  const next = [...L]; next[n] = L[n]!.replace(/(\p{L})(?=\P{L}|$)/u, "$1q");
  const was = new Set(c.parseLines(d.text, d.kind).filter((l) => l.type !== "blank" && !l.done).map((l) => l.line)), { flashed } = arriving(d.kind, d.text, next.join("\n"));
  for (const f of flashed) expect([...was].some((i) => next[i]!.trim() === f), `seed ${s}, line ${n}: ${f}\n${d.text}\n→\n${next.join("\n")}`).toBe(true);
} }, 120_000);
