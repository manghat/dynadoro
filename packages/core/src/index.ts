// Dynadoro's thinking, with no screen attached: the parser, roll-up, answers and the timer. See docs/WEBAPP.md.
// Each file below adds its functions to one shared context (ctx.ts), so a part can only use the parts before it.
export * from "./types";
export { tidyFolders, type Folders } from "./folders";
import type { AppState, Core, CoreHost, Doc } from "./types";
import type { Base, LiveRun } from "./ctx";
import { makeAnswers } from "./answers";
import { Days, type Engine } from "./dates";
import { pageDue, withDue } from "./markdown";
import { cutDates, readDates, writeDates } from "./text";
import { makeClock } from "./clock";
import { makeCommands } from "./commands";
import { makeFresh } from "./fresh";
import { makeLinks } from "./links";
import { makeMap } from "./map";
import { fromMarkdown, toMarkdown } from "./markdown";
import { makeOutline } from "./outline";
import { makePages } from "./pages";
import { makeParse } from "./parse";
import { makePlan } from "./plan";
import { makeRollup } from "./rollup";
import { makeRows } from "./rows";
import { makeRunView } from "./run";
import { makeSide } from "./side";
import { blankDoc, migrateFrom, tidyDocKeys, tidyKeys } from "./state";
import { fmtClock } from "./text";
import { makeTimer } from "./timer";
import { makeTokens } from "./tokens";
import { makeView } from "./view";
import { makeWords } from "./words";

type Why = "local" | "sync" | "tick";
const randomId = () => Math.random().toString(36).slice(2, 10);
const copy = (saved: unknown): unknown => (saved && typeof saved === "object" ? structuredClone(saved) : saved);

/** Every part, wired up. The tests reach in here; the app only sees `createCore`. */
export function assemble(saved: unknown, host: CoreHost) {
  const now = () => host.now(), uid = () => host.uid?.() ?? randomId();
  const watchers = new Set<(why: Why) => void>();
  let depth = 0, waiting: Why | null = null;
  const base: Base & { version: number } = {
    S: migrateFrom(copy(saved), { now, uid }),
    get run() { return this.S.run as LiveRun | null; },
    set run(r) { this.S.run = r as AppState["run"]; },
    version: 0, host, now, uid, today: () => new Date(now()).toLocaleDateString("en-CA", { timeZone: host.timeZone }),
    commit(why = "local") { this.version++; if (!depth) watchers.forEach((fn) => fn(why)); else if (why !== "tick" || !waiting) waiting = why; /* the clock moving on never hides what a person did */ },
    cue(cue, manual) { host.cue?.(cue, manual); },
    runEdited() {}, dates: null as unknown as Engine, // made below, once what it reads is there
  };
  // However much one command changes, whoever is watching hears about it once, when it's done.
  function together<T>(fn: () => T): T {
    depth++;
    try { return fn(); } finally { if (!--depth && waiting) { const why = waiting; waiting = null; watchers.forEach((f) => f(why)); } }
  }
  const parse = Object.assign(base, makeParse(base));
  const rollup = Object.assign(parse, makeRollup(parse));
  const outline = Object.assign(rollup, makeOutline(rollup));
  const clock = Object.assign(outline, makeClock(outline));
  const plan = Object.assign(clock, makePlan(clock));
  const links = Object.assign(plan, makeLinks(plan));
  const answers = Object.assign(links, makeAnswers(links));
  const pages = Object.assign(answers, makePages(answers));
  const words = Object.assign(pages, makeWords(pages));
  const rows = Object.assign(words, makeRows(words));
  const view = Object.assign(rows, makeView(rows));
  const tokens = Object.assign(view, makeTokens(view));
  const timer = Object.assign(tokens, makeTimer(tokens));
  const run = Object.assign(timer, makeRunView(timer));
  const side = Object.assign(run, makeSide(run));
  const map = Object.assign(side, makeMap(side));
  const c = Object.assign(map, makeCommands(map));
  // A date still being typed: its page without those words, so the line keeps its size and its days meanwhile.
  let draft: Doc | null = null, seen: unknown[] = [];
  const todayPlan = () => { const x = c.planLists()[0]; return x ? c.listDoc(x) : null; };
  c.dates = Days.make({
    today: () => Days.day(c.today()), pomo: () => c.S.settings.pomo, settings: () => c.S.settings, planned: c.plannedSteps,
    todayPlan,
    fresh: () => { const at = [c.version, c.S, c.S.docs, c.today(), draft, c.dates.plan], same = at.every((x, i) => x === seen[i]); seen = at; return same; },
    pages: () => c.S.docs.map((d) => { const doc = draft?.id === d.id ? draft : d; return { doc, lines: () => c.parseLines(doc.text, doc.kind) }; }), linked: (plan, l) => c.linkedStep(plan, l.name),
    due: pageDue, aside: (doc) => c.isAside(doc.dir || ""), cutDates, readDates, writeDates, withDue, dayFirst: host.dayFirst,
  });
  return Object.assign(c, { together, watchers, todayPlan, draftDates: (d: Doc | null) => { draft = d; } }, makeFresh(c));
}
export type Assembled = ReturnType<typeof assemble>;

/** `saved` is whatever was stored (any older shape, or null for a first visit); it is migrated, never trusted. */
export function createCore(saved: unknown, host: CoreHost): Core {
  return coreOf(assemble(saved, host));
}

export function coreOf(c: Assembled): Core {
  c.S.docs.forEach((d) => tidyKeys(c.S, d));
  // Time that passed while nobody was looking is caught up on by the first tick(), once the app is listening.
  if (c.run?.kind === "plan") c.syncRunFromDoc();
  const links = (doc: Parameters<Core["backlinks"]>[0]) => c.backlinks(doc).map((x) => ({ docId: x.doc.id, line: x.line.line }));
  return {
    get state() { return c.S; },
    get version() { return c.version; },
    subscribe(fn) { c.watchers.add(fn); return () => { c.watchers.delete(fn); }; },
    dispatch: (cmd) => c.together(() => c.dispatch(cmd)),
    tick: () => c.together(() => { c.tick(); if (c.settled()) c.commit("tick"); }),
    replace: (change, why = "sync") => c.together(() => {
      c.arrive(() => {
        const before = new Map(c.S.docs.map((d) => [d.id, d.text]));
        change(c.S);
        // Every page gone is a decision made elsewhere, not a first visit: one blank plan, and the settings stay.
        if (!c.S.docs.length) c.S.docs.push(blankDoc(c, "plan", "Today", ""));
        c.S = migrateFrom(c.S, c); c.S.docs.forEach((d) => tidyKeys(c.S, d));
        c.carrySynced(before);
      });
      if (why === "sync") c.arrivedDone();
      c.commit(why);
    }),
    doc: (id) => c.docById(id) ?? null,
    lines(doc) {
      const L = c.parseLines(doc.text, doc.kind), est = c.budgetMarks(doc, L);
      for (const l of L) if (l.type === "group") l.est = est[l.line];
      return L;
    },
    listDoc: c.listDoc, planned: c.plannedSteps, tokens: c.tokens, rows: (doc) => { tidyDocKeys(doc); return c.rows(doc); }, view: (doc, ...a) => { tidyDocKeys(doc); return c.view(doc, ...a); }, marks: c.lineMarks, lists: c.lists, branchPage: c.branchPage, zoomAfter: c.zoomAfter, zoomTitle: c.zoomTitle, summary: (doc) => { tidyDocKeys(doc); return c.summary(doc); },
    side: { node: c.node, children: c.childrenOf, isShut: c.isShut, pins: c.pins, plans: c.plans, rests: c.rests, asides: c.asides, facts: c.facts, map: c.map },
    run: c.runView, ask: c.ask,
    clock: () => (c.isActive(c.run) ? { text: fmtClock(c.remainingMs()), remainingMs: c.remainingMs(), frac: c.fracDone() } : null),
    timeline: c.timeline,
    tags: () => {
      const used = c.tagIndex(), inUse = new Set(used.map(([t]) => t)), more = (t: string) => { const s = c.starterOf(t); return { color: s ? s.color : null, ...(s?.hint ? { hint: s.hint } : {}) }; };
      const spare = c.S.settings.tagStarters === false ? [] : c.starterTags().filter((s) => !inUse.has(s.name));
      return [...used, ...spare.map((s): [string, number] => [s.name, 0])].map(([tag, count]) => ({ tag, count, ...more(tag) }));
    },
    tagged: (tag) => c.tagged(tag).map((x) => ({ docId: x.doc.id, lines: x.lines.map((l) => l.line) })),
    suggest: c.suggest,
    resolve(link, from) {
      const r = c.resolveLink(link, from);
      return !r ? null : r.doc ? { docId: r.doc.id, line: r.line ? r.line.line : null } : { url: r.url };
    },
    backlinks: links, find: c.find, dates: c.dates, draftDates: c.draftDates, todayPlan: c.todayPlan, freshText: c.freshText,
    toMarkdown: (doc) => toMarkdown(doc),
    fromMarkdown(md, fileName) { const { tempo: _, id, ...page } = fromMarkdown(md, fileName); return id ? { ...page, id } : page; },
  };
}

export { isSample } from "./state";
export { dirOf, leafOf } from "./side";
// What the editor needs to know about sublines (docs/PRODUCT.md "Sublines").
export { itemOf, subEnd } from "./outline";
export { fitsStem, fromMarkdown, pageDue, samePage, stemFor, toMarkdown, withDue } from "./markdown";
export { chipOf, type Chip, type DateKind } from "./chip";
export { Days, type Dated, type Day, type DaysHost, type Engine, type Look, type Typed } from "./dates";
export { MD_CODE_RE, MENTION_RE, SUB_RE, codeFences, cutDates, fmtDur, keyPart, linkSpans, mentionsOf, onSize, plainText, readDates, stripMentions, writeDates, type Dates } from "./text";

/** Older shapes to today's, exactly as the shipped app does it. */
export function migrate(saved: unknown): AppState {
  const s = migrateFrom(copy(saved), { now: Date.now, uid: randomId });
  s.docs.forEach((d) => tidyKeys(s, d));
  return s;
}
