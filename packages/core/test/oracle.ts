// The oracle: the shipped app (web/app.js) running headless, so the port can be checked against it line by line.
// `loadOracle()` gives you its TempoTest hooks (see "window.TempoTest" in web/app.js) with a clock you control.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

// OLD_WEB: the web/ folder of another version, to see what a change does to the pages it isn't about.
const root = process.env.OLD_WEB || fileURLToPath(new URL("../../../web/", import.meta.url));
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
  /** As the Mac app: what it has posted to the shell since the last call, and the shell's answers (Tempo.disk). */
  posted(): Record<string, any>[];
  disk(msg: unknown): void;
  /** Its window's document. */
  doc: Document;
  close(): void;
}

export function loadOracle(state: unknown = null, now = Date.UTC(2026, 11, 1, 9, 0, 0), mac: unknown = null): Oracle {
  const html = read("index.html").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<link[^>]*>/g, "");
  const quiet = new VirtualConsole();
  const errors: unknown[] = [];
  quiet.on("jsdomError", (e) => errors.push(e));
  const dom = new JSDOM(html, { url: "http://localhost/web/?test", runScripts: "outside-only", pretendToBeVisual: false, virtualConsole: quiet });
  const w = dom.window as unknown as Record<string, any>;
  w.__now = now;
  // `mac`: run inside the Mac shell, with this as the pages folder it found at launch.
  const sent: string[] = [];
  if (mac) { w.__post = (s: string) => sent.push(s); dom.window.eval("window.webkit = { messageHandlers: { tempo: { postMessage: (m) => __post(JSON.stringify(m)) } } }"); w.__TEMPO_DISK__ = dom.window.eval(`(${JSON.stringify(mac)})`); if (state) w.__TEMPO_STATE__ = dom.window.eval(`(${JSON.stringify(state)})`); }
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
  for (const f of ["sync/merge.js", "sync/client.js", "fx.js", ...(process.env.OLD_WEB ? [] : ["dates/core.js", "dates/ui.js"])]) dom.window.eval(read(f));
  // Sync's way in has no test hook: hand it over from the copy we run, leaving the file alone.
  const app = read("app.js"), door = "const Sync = DynaSync.createSync({";
  if (app.split(door).length !== 2) throw new Error("the old app's sync has moved; see oracle.ts");
  dom.window.eval(app.replace(door, `if (window.TempoTest) window.TempoTest.syncHost = syncHost;\n  ${door}`));
  if (!w.TempoTest) throw new Error(`the old app didn't boot: ${errors.map(String).join("; ")}`);
  return {
    T: w.TempoTest,
    setNow: (ms) => { w.__now = ms; },
    strip: (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&(amp|lt|gt|quot|#39);/g, (_, c: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[c] ?? "").replace(/\s+/g, " ").trim(),
    runTimers(ms) { const all = [...w.__later] as [number, { fn(): void; ms: number; at: number }][]; w.__later.clear();
      for (const [id, t] of all) if (t.ms === ms && t.at > w.__now) w.__later.set(id, t); else if (t.ms === ms) t.fn(); },
    press(act) { const b = w.document.createElement("button"); b.dataset.act = act; w.document.body.append(b); b.click(); b.remove(); },
    cues: () => w.__cues.splice(0),
    posted: () => sent.splice(0).map((s) => JSON.parse(s)),
    disk: (m) => w.Tempo.disk(dom.window.eval(`(${JSON.stringify(m)})`)),
    doc: w.document as Document,
    close: () => dom.window.close(),
  };
}
