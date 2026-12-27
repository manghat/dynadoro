// The shipped sounds. A browser plays nothing until it's been touched, so the first tap or key wakes the audio and
// loads the chosen pack; after that a chime at a block's end needs no tap.
import type { Core, Settings } from "@dynadoro/core";

const at = (name: string) => `${import.meta.env.BASE_URL}sounds/${name}.m4a`;
export interface Sound {
  /** `focus`, `break`, `done`, `warn`, `win`, in the chosen pack. Ambience has its own way in. */
  play(cue: string, volume?: number): void;
  preview(what: { sound: Settings["sound"] } | { ambience: Settings["ambience"] }): void;
  dialTick(): void;
  /** Called a few times a second: fades ambience in and out with the block. */
  tick(quiet: boolean): void;
  stop(): void;
}
type Session = { type: string };

export function createSound(core: Core): Sound {
  let ctx: AudioContext | null = null;
  const loaded = new Map<string, Promise<AudioBuffer | null>>();
  const settings = () => core.state.settings, level = () => settings().volume / 100;

  // A chime ducks music for a moment instead of stopping it; ambience counts as playback, so a phone on silent still
  // plays the rain you asked for.
  function session(type: "transient" | "playback") {
    const s = (navigator as { audioSession?: Session }).audioSession;
    if (s && s.type !== type) try { s.type = type; } catch { /* the browser decides */ }
  }
  function load(name: string): Promise<AudioBuffer | null> {
    let p = loaded.get(name);
    if (!p) {
      p = fetch(at(name)).then((r) => { if (!r.ok) throw new Error(name); return r.arrayBuffer(); }).then((b) => ctx!.decodeAudioData(b));
      p = p.catch(() => { loaded.delete(name); return null; });
      loaded.set(name, p);
    }
    return p;
  }
  const loadPack = () => { const s = settings().sound; if (ctx && s !== "off") for (const c of ["focus", "break", "done", "warn", "win"]) void load(`${s}-${c}`); };
  function wake() {
    try {
      if (!ctx) { ctx = new AudioContext(); session("transient"); loadPack(); }
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
      rain.unlock(settings().ambience);
    } catch { /* no audio here: the timer still runs */ }
  }
  const off = new AbortController();
  for (const t of ["pointerup", "keydown"]) addEventListener(t, wake, { capture: true, signal: off.signal });

  async function play(name: string, volume = level()) {
    if (!ctx || !volume) return;
    const asked = performance.now(), buffer = await load(name);
    // Loading took so long that it would sound like something else had happened.
    if (!buffer || !ctx || performance.now() - asked > 3000) return;
    if (ctx.state !== "running") await ctx.resume().catch(() => {});
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buffer; gain.gain.value = Math.min(1, volume);
    src.connect(gain).connect(ctx.destination); src.start();
  }
  const rain = ambience(() => ctx);
  let pack = settings().sound, hearUntil = 0, hear: Settings["ambience"] = "off";
  const unsubscribe = core.subscribe(() => { if (settings().sound !== pack) { pack = settings().sound; loadPack(); } });

  return {
    play: (cue, volume) => { const s = settings().sound; if (s !== "off") void play(`${s}-${cue}`, volume); },
    preview(what) {
      wake();
      if ("sound" in what) { if (what.sound !== "off") void play(`${what.sound}-focus`); }
      else { rain.unlock(what.ambience); hear = what.ambience; hearUntil = hear === "off" ? 0 : Date.now() + 6000; }
    },
    // One notch of the number dial: barely there.
    dialTick() {
      if (settings().sound === "off" || !level() || !ctx) return;
      const osc = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; osc.type = "triangle";
      osc.frequency.setValueAtTime(1900, t); osc.frequency.exponentialRampToValueAtTime(900, t + 0.02);
      g.gain.setValueAtTime(0.05 * level(), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
      osc.connect(g).connect(ctx.destination); osc.start(t); osc.stop(t + 0.03);
    },
    tick(quiet) {
      const s = settings(), r = core.state.run, trying = Date.now() < hearUntil; let target = 0, name = s.ambience;
      if (name !== "off" && !quiet && r?.phase === "running" && !core.run()?.isBreak) {
        // In once the chime has had its moment, out over the last ten seconds.
        target = level() * 0.5 * Math.min(1, (core.clock()?.remainingMs ?? 0) / 10_000) * (Date.now() - r.segStart < 1500 ? 0 : 1);
      }
      if (trying) { name = hear; target = Math.max(target, level() * 0.5); }
      if (ctx) session(target > 0 ? "playback" : "transient");
      rain.set(name, target);
    },
    stop() { off.abort(); unsubscribe(); rain.set("off", 0); void ctx?.close().catch(() => {}); },
  };
}

/** One looping track that fades. An element rather than a buffer: these are long, and it streams. */
function ambience(context: () => AudioContext | null) {
  let el: HTMLAudioElement | null = null, gain: GainNode | null = null, name = "off", now = 0, unlocked = false;
  const setLevel = (v: number) => { now = v; if (gain) gain.gain.value = v; else if (el) el.volume = v; };
  function make(): HTMLAudioElement {
    if (el) return el;
    el = new Audio(); el.loop = true; el.preload = "none";
    // iPhones ignore `volume`: there it goes through the audio graph.
    el.volume = 0.5; const ctx = context();
    if (el.volume !== 0.5 && ctx) { gain = ctx.createGain(); gain.gain.value = 0; ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination); }
    return el;
  }
  return {
    // Safari lets an element play later on its own if a tap has started it once, with something real to play.
    unlock(want: string) {
      if (unlocked || want === "off") return;
      unlocked = true;
      const a = make(); a.src = at(`amb-${want}`); name = want; a.muted = true;
      const rest = () => { if (now === 0) a.pause(); a.muted = false; };
      a.play().then(rest, rest);
    },
    set(want: string, target: number) {
      if (target > 0 && want !== name) { const a = make(); a.pause(); a.src = at(`amb-${want}`); name = want; setLevel(0); }
      if (!el || name === "off") return;
      if (target > 0 && el.paused) el.play().catch(() => {});
      const step = target > now ? 0.02 : 0.04;
      setLevel(Math.max(0, Math.min(1, now + Math.max(-step, Math.min(step, target - now)))));
      if (target === 0 && now <= 0.001 && !el.paused) el.pause();
    },
  };
}
