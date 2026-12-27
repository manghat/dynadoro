// The timer against the shipped app: the same pages, the same presses and edits at the same times, and after every one
// the same run object, pages, answers, sounds and timeline. A failure names its seed and what had been done.
import { afterAll, beforeAll, expect, test } from "vitest";
import { assemble, coreOf, type Assembled } from "../src/index";
import type { Command, Core, Doc } from "../src/types";
import { draw, shipped } from "./draw";
import { page, pageText, rng, type Rand } from "./gen";
import { loadOracle, type Oracle } from "./oracle";

const RUNS = Number(process.env.RUNS || 200), FIRST = Number(process.env.SEED || 1), START = Date.UTC(2026, 11, 1, 9, 0, 0);
let o: Oracle, c: Assembled, core: Core, now = START, cues: string[] = [];
beforeAll(() => {
  o = loadOracle(null, START);
  c = assemble(JSON.parse(JSON.stringify(o.T.state())), { now: () => now, cue: (cue) => cues.push(cue === "held" ? "warn" : cue) }); core = coreOf(c);
});
afterAll(() => o.close());
const plain = (x: unknown): any => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const at = (ms: number) => { now = ms; o.setNow(ms); };

function setUp(r: Rand) {
  at(START);
  const docs = [page(r, "x"), page(r, "launch", "project", "Launch", 8), page(r, "today", "plan", "Today", 8)];
  // `? now` crashes the shipped app once a plan's last block is won (core.test.ts covers ours).
  for (const d of docs) d.text = d.text.replaceAll("? now", "? next");
  for (const d of docs) for (const l of c.parseLines(d.text, d.kind)) {
    if (l.type === "task" && r.chance(0.2)) d.progress[l.key] = l.count != null ? r.int(l.count + 1) : r.int(l.mins || 1);
    if (l.kids && !d.zoom && r.chance(0.06)) d.zoom = l.key;
  }
  const settings = { pomo: 25, short: 5, long: 15, longEvery: r.pick([2, 4]), hideDone: false, focusMode: false, startNext: r.pick(["ask", "away", "auto", "auto"]), earlyFinish: r.pick(["won", "roll"]), autoBreak: r.chance(0.6), focusStart: r.pick(["last", "on", "off"]) };
  for (const S of [o.T.state(), c.S]) { S.docs = plain(docs); S.current = "x"; S.run = null; S.pomoStreak = 0; S.wins = { day: "", n: 0 }; Object.assign(S.settings, settings); }
  c.askView = null; o.runTimers(-1); o.cues(); cues = [];
}
const texts = (S: any) => plain(S.docs.map((d: Doc) => [d.id, d.text, d.progress, d.took || {}, d.zoom]));
const caught = <T>(fn: () => T): T | string => { try { return fn(); } catch { return "threw"; } };

function same(what: string) {
  const S = o.T.state();
  expect(plain(c.S.run), what).toEqual(plain(S.run));
  expect(texts(c.S), what).toEqual(texts(S));
  expect([c.S.pomoStreak, plain(c.S.wins), c.S.settings.focusMode], what).toEqual([S.pomoStreak, plain(S.wins), S.settings.focusMode]);
  expect(cues.splice(0), `sounds: ${what}`).toEqual(o.cues());
  expect(plain(c.timeline()), `timeline: ${what}`).toEqual(plain(o.T.timeline()));
  for (const d of c.S.docs) {
    const was = S.docs.find((x: Doc) => x.id === d.id), theirs = caught(() => o.T.ledgerRows(was)); if (theirs === "threw") continue;
    const mine = c.rows(d);
    d.text.split("\n").forEach((_, i) => {
      const w = shipped(theirs[i], d.id); if (w) w.html = w.html.replace(/<button class="a-when" data-goto="([^:"]*):(\d+)"[^>]*>(.*?)<\/button>/, "<goto $1 $2>$3</goto>");
      expect(draw(mine[i], d.kind === "plan", d.id), `line ${i} of ${d.id}: ${what}\n${d.text}`).toEqual(w);
    });
    expect(c.lineMarks(d).map((m) => m.trim()), what).toEqual(d.text.split("\n").map((_, i) => (o.T.lineMarks(was)[i] || "").trim()));
  }
  const v = core.run();
  if (v && S.run) {
    const card = o.strip(o.T.runCardHTML(S.run, S.docs.find((d: Doc) => d.id === S.run.docId) || S.docs[0]));
    for (const t of [v.eyebrow, v.title, ...(v.held || !v.until ? [] : [v.until]), ...(v.primary && !v.held && v.primary.cmd.do !== "toggle" ? [v.primary.label] : [])]) expect(card, what).toContain(t.replace(/\s+/g, " ").trim());
  }
}

/** One press or edit in both apps. */
function act(r: Rand): string {
  const S = o.T.state(), run = c.run, both = (cmd: Command, was: () => void, name: string = cmd.do) => {
    const a = core.dispatch(cmd); was();
    if (a.confirm) { core.dispatch(cmd); was(); }
    return name;
  };
  const x = r.next();
  if (!run || x < 0.12) {
    const d = r.pick(c.S.docs), v = c.view(d), on = v.hidden.flatMap((h, i) => (h ? [] : [i])); if (!on.length) return "nothing";
    const line = r.pick(on), caret = r.chance(0.85);
    core.dispatch({ do: "select", docId: d.id }); o.T.select(d.id);
    if (!caret) { o.T.focusLine(line); (o.T.editors[0] ?? o.T.editors.find(Boolean)).userAt = 0; } else o.T.focusLine(line);
    return both({ do: "start", docId: d.id, line: caret ? line : null }, () => o.T.timerCommand("start"), `start ${d.id} at ${caret ? line : "top"}`);
  }
  if (x < 0.2) return both({ do: "toggle" }, () => o.T.timerCommand("toggle"));
  if (x < 0.3) return both({ do: "skip" }, () => o.T.cmd("skip"));
  if (x < 0.35) return both({ do: "add5" }, () => o.T.cmd("add5"));
  if (x < 0.38) return both({ do: "restartBlock" }, () => o.T.cmd("restart"));
  if (x < 0.4) return both({ do: "end" }, () => o.T.timerCommand("end"));
  if (x < 0.52) return both({ do: "done" }, () => o.T.doneRun());
  if (x < 0.58 && run.won) return both({ do: "wonNext" }, () => o.T.wonPrimary());
  if (x < 0.62 && run.won && run.kind === "project") return both({ do: "wonBreak" }, () => o.press("breakNow"));
  if (x < 0.64 && run.toast) return both({ do: "breather" }, () => o.press("breather"));
  if (x < 0.66 && run.phase === "ready" && run.pending) return both({ do: "skipBreak" }, () => o.press("skipbreak"));
  if (x < 0.76 && c.activeAsk()) { const a = c.activeAsk()!, w = r.pick(["done", "more", "later"] as const); return both({ do: "answer", docId: a.docId, key: a.key, with: w }, () => o.T.askAct(w === "more" ? "onemore" : w), `answer ${w}`); }
  if (x < 0.96) {
    // Mostly on the page the timer is on, where an edit has to reach the run.
    const d = r.chance(0.8) ? c.docById(run.docId)! : r.pick(c.S.docs), was = S.docs.find((y: Doc) => y.id === d.id), ls = d.text.split("\n"), i = r.int(ls.length), y = r.next();
    let name = `edit ${d.id}`;
    if (y < 0.45) { const m = c.toggleChecks(d.text, d.kind, [i]); if (!m) return "nothing"; ls.splice(0, ls.length, ...m.text.split("\n")); name = `check ${d.id} ${i}`; }
    else if (y < 0.65) ls.splice(i, 1); else if (y < 0.85) ls.splice(i, 0, pageText(r, 1).replaceAll("? now", "? next")); else ls[i] = ls[i]!.replace(/\d+/, String(1 + r.int(40)));
    c.onDocText(d, ls.join("\n")); o.T.onDocText(was, ls.join("\n"));
    return name;
  }
  return "wait";
}

test("random runs", () => {
  for (let s = FIRST; s < FIRST + RUNS; s++) {
    const r = rng(s), did: string[] = [];
    try {
      setUp(r); did.push(JSON.stringify(c.S.docs.map((d) => [d.id, d.kind, d.text, d.zoom])));
      for (let i = 4 + r.int(12); i > 0; i--) {
        did.push(act(r)); same(did.join(" → "));
        at(now + 1500 + (r.chance(0.12) ? r.int(5 * 3600000) : r.int(r.pick([5000, 60000, 1600000]))));
        o.runTimers(1200); o.T.advance(); core.tick();
        did.push(`+${Math.round((now - START) / 1000)}s`); same(did.join(" → "));
      }
    } catch (e) { (e as Error).message = `seed ${s}: ${(e as Error).message}`; throw e; }
  }
}, 600_000);
