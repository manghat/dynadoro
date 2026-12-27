// A stand-in for @dynadoro/core until the real one lands: enough of the contract to save, sync and ring. Plans only,
// "Title - minutes" lines, blocks that run on by themselves. Tests that need real parsing use the shipped app (oracle).
import type { AppState, Command, CommandResult, Core, CoreHost, Doc, Run, TimelineEntry } from "@dynadoro/core";

const SAMPLES = ["Work on proposal - 20", "Competitive research - 3"];
const id = () => Math.random().toString(36).slice(2, 10);
const doc = (name: string, text: string): Doc => ({ id: id(), kind: "plan", name, text, progress: {}, took: {}, folded: {}, zoom: null, created: Date.now(), file: null, meta: [] });

export function migrate(saved: unknown): AppState {
  const s = saved as Partial<AppState> | null;
  if (s && Array.isArray(s.docs) && s.docs.length) return { v: 4, pomoStreak: 0, run: null, wins: { day: "", n: 0 }, onDisk: false, folder: null, unsynced: [], ...s, settings: { ...s.settings } } as AppState;
  const a = doc("Today", SAMPLES[0]!), b = doc("Launch", SAMPLES[1]!);
  return { v: 4, current: a.id, docs: [a, b], pomoStreak: 0, run: null, wins: { day: "", n: 0 }, onDisk: false, folder: null, unsynced: [], settings: { pomo: 25, sound: "bowl", ambience: "off", volume: 70, warn: true, theme: "dark", focusMode: false } as unknown as AppState["settings"] };
}
export const isSample = (d: Doc) => SAMPLES.includes(d.text);

export function createCore(saved: unknown, host: CoreHost): Core {
  const state = migrate(saved), fns = new Set<(why: "local" | "sync" | "tick") => void>();
  let version = 0;
  const say = (why: "local" | "sync" | "tick") => { version++; for (const f of Array.from(fns)) f(why); };
  const find = (x: string) => state.docs.find((d) => d.id === x) ?? null;
  const items = (d: Doc) => d.text.split("\n").flatMap((raw, line) => { const m = /^(.*?) - ([\d.]+)$/.exec(raw); return m ? [{ key: m[1]!.toLowerCase(), title: m[1]!, note: "", mins: +m[2]!, isBreak: raw.startsWith("break"), line }] : []; });
  const cur = (r: Run | null) => r?.items?.[r.index ?? 0];
  const left = () => { const r = state.run; return r && cur(r) ? r.segStart + cur(r)!.mins * 6e4 + r.extra - (r.pausedAt ?? host.now()) : 0; };
  const timeline = (): TimelineEntry[] => {
    const r = state.run; if (r?.phase !== "running") return [];
    let end = r.segStart; const out: TimelineEntry[] = [];
    for (let i = r.index ?? 0; i < r.items!.length; i++) {
      const it = r.items![i]!, nx = r.items![i + 1], start = end; end = start + it.mins * 6e4 + (i === r.index ? r.extra : 0);
      out.push({ startAt: start, endAt: end, title: it.title, isBreak: it.isBreak, cue: nx ? (nx.isBreak ? "break" : "focus") : "done", nTitle: nx ? `Up next: ${nx.title}` : "Plan complete", nBody: `Time's up on ${it.title}.` });
    }
    return out;
  };
  const core = {
    state, get version() { return version; },
    subscribe(fn: (why: "local" | "sync" | "tick") => void) { fns.add(fn); return () => fns.delete(fn); },
    dispatch(c: Command): CommandResult {
      const r = state.run; let out: CommandResult = { ok: true };
      if (c.do === "text") { const d = find(c.docId); if (!d) return { ok: false }; d.text = c.text; }
      else if (c.do === "newDoc") { const d = doc(c.name ?? "", c.text ?? ""); d.kind = c.kind; state.docs.push(d); state.current = d.id; out = { ok: true, docId: d.id }; }
      else if (c.do === "delete") { state.docs = state.docs.filter((d) => d.id !== c.docId); if (!state.docs.length) state.docs.push(doc("Today", "")); if (!find(state.current)) state.current = state.docs[0]!.id; }
      else if (c.do === "select") state.current = c.docId;
      else if (c.do === "rename") find(c.docId)!.name = c.name;
      else if (c.do === "set") Object.assign(state.settings, c.settings);
      else if (c.do === "start") { const now = host.now(), it = items(find(c.docId)!); if (!it.length) return { ok: false }; state.run = { docId: c.docId, kind: "plan", phase: "running", segStart: now, pausedAt: null, extra: 0, startedAt: now, items: it, index: 0, curKey: it[0]!.key }; host.cue?.("focus", true); }
      else if (c.do === "toggle" && r) { const now = host.now(); if (r.phase === "paused") { r.segStart += now - r.pausedAt!; r.pausedAt = null; r.phase = "running"; } else { r.pausedAt = now; r.phase = "paused"; } }
      else if (c.do === "end") state.run = null;
      else return { ok: false };
      say("local"); return out;
    },
    tick() {
      const r = state.run; if (r?.phase !== "running" || left() > 0) return;
      while (state.run?.phase === "running" && left() <= 0) {
        const nx = r.items![r.index! + 1];
        r.segStart += cur(r)!.mins * 6e4 + r.extra; r.extra = 0;
        if (nx) { r.index!++; r.curKey = nx.key; host.cue?.(nx.isBreak ? "break" : "focus", false); }
        else { r.phase = "done"; r.finishedAt = r.segStart; host.cue?.("done", false); }
      }
      say("tick");
    },
    replace(change: (s: AppState) => void) { change(state); if (!find(state.current)) state.current = state.docs[0]!.id; if (state.run && !find(state.run.docId)) state.run = null; say("sync"); },
    doc: find,
    lines: (d: Doc) => d.text.split("\n").map((raw, line) => ({ raw, line, type: "task" })),
    run: () => { const r = state.run, it = cur(r); return r && it ? { docId: r.docId, docName: find(r.docId)?.name ?? "", phase: r.phase, held: false, paused: r.phase === "paused", isBreak: it.isBreak, title: it.title, remainingMs: left() } : null; },
    clock: () => { const r = state.run; if (!r || (r.phase !== "running" && r.phase !== "paused")) return null; const ms = Math.max(0, left()), s = Math.ceil(ms / 1000); return { text: `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, remainingMs: ms, frac: 0 }; },
    timeline,
    toMarkdown: (d: Doc) => `# ${d.name}\n\n${d.text}\n`,
    fromMarkdown: (md: string, file: string) => ({ kind: "plan" as const, name: file.replace(/\.md$/, ""), text: md }),
  };
  return core as unknown as Core;
}
