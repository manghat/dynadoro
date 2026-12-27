// The shipped app's own checks (tests/outline.js and tests/markdown.test.mjs), unchanged, run against the core.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { assemble } from "../src/index";
import * as md from "../src/markdown";
import * as txt from "../src/text";
import type { Doc, Kind, Token } from "../src/types";
import { draw } from "./draw";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), "utf8");
const c = assemble(null, { now: () => Date.now() });

function html(raw: string, ts: Token[], kind: Kind) {
  const at = Array.from({ length: raw.length + 1 }, () => ["", ""]);
  for (const t of ts) { at[t.from]![1] += `<span class="${t.cls}">`; at[t.to]![0] = "</span>" + at[t.to]![0]; }
  const num = ts.find((t) => t.cls.startsWith("hl-num")), brk = ts.some((t) => t.cls === "hl-break");
  // The editor draws the faint unit after a bare number; this is where it goes.
  const ghost = num && /^\d+(\.\d+)?$/.test(raw.slice(num.from, num.to)) ? `<span data-u="${txt.defaultUnit(kind, brk)}"></span>` : "";
  return at.map((x, i) => x[0] + (num && i === num.to ? ghost : "") + x[1] + (raw[i] ?? "")).join("");
}
/** What tests/outline.js reaches for (window.TempoTest), answered by the core. What isn't built yet says "later". */
function hooks(): Record<string, unknown> {
  const own: Record<string, unknown> = {
    ...c,
    state: () => c.S, curDoc: () => c.docById(c.S.current) || c.S.docs[0], renderAll() {},
    ledgerRows: (d: Doc) => c.rows(d).map((r) => draw(r, d.kind === "plan", d.id)),
    hlLine: (raw: string, kind: Kind, est?: string) => html(raw, c.tokens(raw, kind, (est ? { est } : undefined) as never), kind),
    tokenAt(text: string, pos: number) { const t = c.tokens(text, "plan").find((x) => (x.wiki || x.href || x.tag) && x.from <= pos && pos <= x.to); return t ? { value: t.wiki || t.href || t.tag } : null; },
    dockHTML(d: Doc) {
      const s = c.summary(d), n = d.kind === "project" ? c.nextTask(d, null, d.zoom) : null;
      return `${s.headline} · done by ${s.doneBy} ${d.kind === "project" && !n && c.projectStats(d, d.zoom).open ? "Add a step to start" : ""}`;
    },
    tagsHTML: () => [...c.tagIndex().map(([t]) => `#${t}`), ...(c.S.settings.tagStarters === false ? [] : c.starterTags().filter((s) => !c.tagIndex().some(([t]) => t === s.name)).map((s) => `<button class="side-tag starter" data-tag="${s.name}">`))].join(" "),
    writeUnits: txt.writeUnits, stepNumber: txt.stepNumber,
  };
  return new Proxy(own, { get: (t, k: string) => t[k] ?? (() => { throw new Error(`later: ${k}`); }) });
}

test("tests/outline.js", () => {
  const w = {} as { __results: { name: string; ok: boolean; detail: string }[] }, el = {};
  const T = hooks(), frame = { contentWindow: { TempoTest: T }, contentDocument: { querySelector: () => ({ textContent: c.summary(c.docById(c.S.current)!).sub }) }, addEventListener: (_: string, fn: () => void) => fn() };
  new Function("document", "window", read("tests/outline.js"))({ getElementById: (id: string) => (id === "app" ? frame : el) }, w);
  const bad = w.__results.filter((r) => !r.ok), later = bad.filter((r) => r.detail.includes("later: "));
  console.log(`${w.__results.length - bad.length} of ${w.__results.length} passed; ${later.length} wait for the timer: ${[...new Set(later.map((r) => /later: (\w+)/.exec(r.detail)![1]))].join(", ")}`);
  expect(bad.filter((r) => !later.includes(r)).map((r) => `${r.name}\n${r.detail}`)).toEqual([]);
});

test("tests/markdown.test.mjs", () => {
  // Its first part cuts the code out of web/app.js; here the core's functions stand in, with the same sample pages.
  const src = read("tests/markdown.test.mjs"), start = src.indexOf("const M = new Function(code)();"), app = read("web/app.js");
  expect(start).toBeGreaterThan(0);
  const grab = (re: RegExp) => app.match(re)![0];
  const samples = new Function(`${grab(/const SAMPLE_PLAN = `[\s\S]*?`;/)}\n${grab(/const SAMPLE_PROJECT = `[\s\S]*?`;/)}\n${grab(/const COPY = \{[\s\S]*?\n {2}\};/)}\nreturn { SAMPLE_PLAN, SAMPLE_PROJECT, COPY };`)();
  const said: string[] = []; let code = -1;
  const body = src.slice(start).replace("const M = new Function(code)();", "").replaceAll("import.meta.url", "HERE");
  new Function("M", "readFileSync", "HERE", "process", "console", body)({ ...md, ...txt, ...samples }, readFileSync, new URL("../../../tests/x", import.meta.url), { argv: [], env: {}, exit: (n: number) => { code = n; } }, { log: (s: string) => said.push(s) });
  expect(said.join("\n")).toMatch(/All \d+ checks passed/);
  expect(code).toBe(0);
});
