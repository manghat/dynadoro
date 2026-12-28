// The clock, and who hears it. Only the leading tab moves the timer on. It chimes at a block's end if you're not on
// another device; a block that ended while this tab slept is told, with the time it really ended, and not chimed late.
import type { Core, Cue, TimelineEntry } from "@dynadoro/core";
import type { Sound } from "./sound";

const TICK = 250, LATE = 5000, ASLEEP = 5000, SETTLE = 1300; // the core lets an edit settle for 1.2 s
export interface Clock {
  /** The core's cue: `manual` is something a person just did here, and always sounds. */
  cue(cue: Cue, manual: boolean): void;
  /** Move the timer on if it's time (coming back to the tab, taking over the clock). */
  check(): void;
  start(): void; stop(): void;
}
export function createClock(o: {
  core(): Core; sound(): Sound; leading(): boolean; quiet(): boolean;
  say(text: string, ms?: number): void; notify(title: string, body: string): void; passCue(cue: Cue): void;
  /** Read what other tabs saved. */
  refresh(): Promise<void>;
}): Clock {
  let every: ReturnType<typeof setInterval> | undefined, wake: ReturnType<typeof setTimeout> | undefined;
  // What the core said during a tick, and whether a person here caused it.
  let heard: { cue: Cue; manual: boolean } | null = null, here = false, moving = false, badge = false;
  const warned = new Set<number>(), time = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
  // The timeline is worked out afresh on every ask, so ask once per change.
  let line: TimelineEntry[] = [], lineAt = -1;
  const timeline = () => { const c = o.core(); if (lineAt !== c.version) { line = c.timeline(); lineAt = c.version; } return line; };

  // After a sleep, what other tabs saved comes first: the timer may have been paused or ended there.
  let awakeAt = Date.now(), waking = false;
  function check() {
    if (waking) return;
    if (Date.now() - awakeAt > ASLEEP) {
      waking = true;
      void o.refresh().catch(() => {}).then(() => { waking = false; awakeAt = Date.now(); check(); });
      return;
    }
    awakeAt = Date.now();
    move();
  }
  /** The core wants to be asked all the time, whatever the timer is doing: an edit to a running plan settles for a moment
   *  before the timer follows it, and a line just checked off leaves after one. A tab that follows asks too, for what was
   *  done in it, but never ends a block: that's the leader's. */
  function move() {
    const core = o.core(), lead = o.leading(); if (!lead && document.hidden) return;
    const now = Date.now(), over = core.state.run?.phase === "running" && (core.clock()?.remainingMs ?? 1) <= 0; if (over && !lead) return;
    const ended = over ? timeline().filter((e) => e.endAt <= now).at(-1) : undefined;
    heard = null; here = false; moving = true;
    try { core.tick(); } finally { moving = false; }
    const cue = heard as { cue: Cue; manual: boolean } | null; if (!cue) return;
    // Done by someone here (a running line taken out, say): it always sounds. By another device or tab: the usual rule.
    const quiet = !here && (!lead || o.quiet()), late = !cue.manual && !!ended && now - ended.endAt > LATE;
    if (!quiet && !late) o.sound().play(cue.cue === "held" ? "warn" : cue.cue);
    if (!ended || cue.manual || quiet) return;
    const run = core.run(), when = late ? `Ended at ${time.format(ended.endAt)}. ` : "";
    const title = run?.held && !ended.nTitle.startsWith("Ready when you are") ? `Ready when you are: ${run.title}` : ended.nTitle;
    if (document.hidden) o.notify(title, when + ended.nBody);
    else if (late) o.say(`${ended.title} ended at ${time.format(ended.endAt)}, while this was asleep.`, 12_000);
  }
  /** A soft heads-up a minute before the end, for blocks of three minutes or more (as mac/main.swift does it). */
  function warn() {
    const core = o.core(); if (!core.state.settings.warn || !o.leading() || o.quiet() || core.state.run?.phase !== "running") return;
    const now = Date.now(), cur = timeline().find((e) => e.endAt > now); if (!cur) return;
    const left = cur.endAt - now;
    if (cur.endAt - cur.startAt >= 180_000 && left <= 60_000 && left > 50_000 && !warned.has(cur.endAt)) { warned.add(cur.endAt); o.sound().play("warn", (core.state.settings.volume / 100) * 0.8); }
  }
  function show() {
    const core = o.core(), r = core.state.run, on = r?.phase === "running" || r?.phase === "paused", c = on ? core.clock() : null, run = c ? core.run() : null;
    const title = c && run ? `${r!.phase === "paused" ? "❙❙ " : ""}${c.text} · ${run.title}` : "Dynadoro";
    if (document.title !== title) document.title = title;
    // A dot on the app's icon when something waits for you.
    const waits = !!core.run()?.held || r?.phase === "ready";
    if (waits !== badge) { badge = waits; const n = navigator as { setAppBadge?(): Promise<void>; clearAppBadge?(): Promise<void> }; void (waits ? n.setAppBadge?.() : n.clearAppBadge?.())?.catch(() => {}); }
  }
  function beat() { check(); warn(); show(); o.sound().tick(o.quiet() || !o.leading()); }
  // Chrome runs a hidden tab's repeating timers about once a minute. One timeout aimed at the end isn't held back; nor
  // is one for an edit from elsewhere that the timer is about to follow.
  let settles = 0;
  function aim() {
    clearTimeout(wake); if (!document.hidden) return;
    const run = o.core().state.run, now = Date.now(), end = run?.phase === "running" ? Math.max(0, o.core().clock()?.remainingMs ?? 0) + 40 : Infinity;
    const ms = Math.min(end, run && settles > now ? settles - now : Infinity);
    if (ms < Infinity) wake = setTimeout(() => { beat(); aim(); }, ms);
  }
  const seen = () => { check(); aim(); };
  let unsubscribe = () => {};
  return {
    cue(cue, manual) {
      o.passCue(cue);
      if (moving) heard = { cue, manual }; else o.sound().play(cue === "held" ? "warn" : cue);
    },
    check,
    start() { every = setInterval(beat, TICK); document.addEventListener("visibilitychange", seen); unsubscribe = o.core().subscribe((why) => { if (moving && why === "local") here = true; if (why !== "tick") settles = Date.now() + SETTLE; if (document.hidden) aim(); }); beat(); aim(); },
    stop() { clearInterval(every); clearTimeout(wake); document.removeEventListener("visibilitychange", seen); unsubscribe(); },
  };
}
