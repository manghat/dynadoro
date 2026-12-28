// The oracle: the shipped app (web/app.js) running headless, so the port can be checked against it line by line.
// `loadOracle()` gives you its TempoTest hooks (see "window.TempoTest" in web/app.js) with a clock you control.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

const root = fileURLToPath(new URL("../../../web/", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");

// The old app is untyped.
export type OracleHooks = Record<string, any>;
export interface Oracle {
  T: OracleHooks;
  /** Set the clock (ms since epoch). Date.now() and new Date() inside the old app read it. */
  setNow(ms: number): void;
  /** Text of the HTML it returns, the way tests/outline.js reads it. */
  strip(html: unknown): string;
  /** Run what the old app put off by exactly `ms`, if that time has passed (its setTimeout never fires on its own). Drops the rest. */
  runTimers(ms: number): void;
  /** Press one of its buttons ([data-act]). */
  press(act: string): void;
  /** The sounds it has played, by cue, since the last call. */
  cues(): string[];
  close(): void;
}

// The one place the port means to differ (docs/handoff/20-web-core.REPORT.md, "A new name on a line that's asking"):
// the run's log, open question and "ten more minutes" follow a renamed line. With `carryAsked` the copy we run does so
// too, so the random runs still compare everything else, and what follows from it, with the shipped app.
const CARRY = `function __carry(r, o, n) {
    const log = r.log || [];
    if (!log.some((e) => e.key === n.key)) for (const e of log) if (e.key === o.key) e.key = n.key;
    if (r.ask && r.ask.key === o.key) { r.ask.key = n.key; if (r.ask.title != null) r.ask.title = n.title; }
    if (r.more === o.key) r.more = n.key;
  }
  function __carrySynced(was) {
    const r = S.run, d = r && docById(r.docId); if (!d || was[d.id] == null || was[d.id] === d.text) return;
    const a = was[d.id].split('\\n'), b = d.text.split('\\n'), A = parseLines(was[d.id], d.kind), B = parseLines(d.text, d.kind), by = b.length - a.length;
    let top = 0, end = 0; while (top < Math.min(a.length, b.length) && a[top] === b[top]) top++;
    while (end < Math.min(a.length, b.length) - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    const has = (L, k) => L.some((l) => l.type !== 'blank' && l.key === k);
    const go = (i, j) => { const o = A[i], n = B[j]; if (o.type !== 'blank' && n.type !== 'blank' && o.key !== n.key && !has(B, o.key) && !has(A, n.key)) __carry(r, o, n); };
    for (let i = 0; i < top; i++) go(i, i);
    if (!by) for (let i = top; i < a.length - end; i++) go(i, i);
    for (let i = a.length - 1; i >= a.length - end; i--) go(i, i + by);
  }
  `;
function patch(src: string, at: string, to: string): string {
  if (src.split(at).length !== 2) throw new Error(`the old app has moved on; see oracle.ts: ${at}`);
  return src.replace(at, () => to);
}

export function loadOracle(state: unknown = null, now = Date.UTC(2026, 11, 1, 9, 0, 0), { carryAsked = false } = {}): Oracle {
  const html = read("index.html").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<link[^>]*>/g, "");
  const quiet = new VirtualConsole();
  const errors: unknown[] = [];
  quiet.on("jsdomError", (e) => errors.push(e));
  const dom = new JSDOM(html, { url: "http://localhost/web/?test", runScripts: "outside-only", pretendToBeVisual: false, virtualConsole: quiet });
  const w = dom.window as unknown as Record<string, any>;
  w.__now = now;
  if (state) w.localStorage.setItem("tempo.v2", JSON.stringify(state));
  dom.window.eval(`(() => {
    const Real = Date;
    class Fake extends Real { constructor(...a) { if (a.length) super(...a); else super(window.__now); } static now() { return window.__now; } }
    window.Date = Fake;
    // No timers: a test moves the clock and calls advance() itself.
    window.__later = new Map(); window.__cues = []; let id = 1;
    window.setInterval = () => 0; window.setTimeout = (fn, ms) => { window.__later.set(++id, { fn, ms, at: window.__now + ms }); return id; }; window.clearTimeout = (n) => { window.__later.delete(n); }; window.requestAnimationFrame = () => 0; window.cancelAnimationFrame = () => {};
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} });
    window.fetch = () => Promise.reject(new Error('offline'));
    window.scrollTo = () => {}; window.scrollBy = () => {};
    class Obs { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
    window.ResizeObserver = Obs; window.IntersectionObserver = Obs;
    window.Audio = class { constructor(src) { const m = /-(\\w+)\\.m4a/.exec(src || ''); if (m) window.__cues.push(m[1]); } play() { return Promise.resolve(); } pause() {} addEventListener() {} };
    document.fonts = { ready: new Promise(() => {}), load: () => Promise.resolve([]), addEventListener() {} };
    Element.prototype.scrollIntoView = () => {}; Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {}, addEventListener() {} });
    Range.prototype.getClientRects = () => []; Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
    const ctx = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : ctx), apply: () => ctx, set: () => true });
    HTMLCanvasElement.prototype.getContext = () => ctx;
  })()`);
  for (const f of ["sync/merge.js", "sync/client.js", "fx.js"]) dom.window.eval(read(f));
  // Sync's way in has no test hook: hand it over from the copy we run, leaving the file alone.
  const door = "const Sync = DynaSync.createSync({";
  let app = patch(read("app.js"), door, `if (window.TempoTest) window.TempoTest.syncHost = syncHost;\n  ${door}`);
  if (carryAsked) {
    const items = "if (r.items) r.items.forEach((it) => { if (it.key === o.key) it.key = n.key; });", keys = "function carryKeys(doc, oldText, newText, known) {", apply = "apply(v) {", run = "if (v.run) S.run = clone(v.run.v) || null;";
    app = patch(app, items, `${items} __carry(r, o, n);`); app = patch(app, keys, CARRY + keys);
    app = patch(app, apply, `${apply} const __was = Object.fromEntries(S.docs.map((d) => [d.id, d.text]));`); app = patch(app, run, `${run} __carrySynced(__was);`);
  }
  dom.window.eval(app);
  if (!w.TempoTest) throw new Error(`the old app didn't boot: ${errors.map(String).join("; ")}`);
  return {
    T: w.TempoTest,
    setNow: (ms) => { w.__now = ms; },
    strip: (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&(amp|lt|gt|quot|#39);/g, (_, c: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[c] ?? "").replace(/\s+/g, " ").trim(),
    runTimers(ms) { const all = [...w.__later] as [number, { fn(): void; ms: number; at: number }][]; w.__later.clear();
      for (const [id, t] of all) if (t.ms === ms && t.at > w.__now) w.__later.set(id, t); else if (t.ms === ms) t.fn(); },
    press(act) { const b = w.document.createElement("button"); b.dataset.act = act; w.document.body.append(b); b.click(); b.remove(); },
    cues: () => w.__cues.splice(0),
    close: () => dom.window.close(),
  };
}
