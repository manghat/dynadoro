import { createCore, type Row } from "@dynadoro/core";
import { Button } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { LineText } from "./line";
import { pageName } from "./places";
import type { SharedPage } from "./ports";
import { ShellContext, useCore, useShell } from "./shell";

type State = "opening" | "live" | "offline" | "ended" | "bad";
const SAYS: Record<State, string> = {
  opening: "Opening…", live: "You see changes as they’re made", offline: "Can’t reach it just now, so this is how it was", ended: "This link has ended. This is how it was", bad: "",
};
export interface SharedWatcherPlatform {
  look(code: string, version: number): Promise<{ version: number; page: SharedPage | null }>;
  watchView?(code: string, handlers: {
    onUpdate(got: { version: number; page: SharedPage }): void;
    onVersion(version: number): void;
    onEnded(): void;
    onState?(wsConnected: boolean): void;
  }): () => void;
}
export function createSharedWatcher(
  code: string,
  platform: SharedWatcherPlatform,
  onChange: (next: { page?: SharedPage | null; state?: State }) => void,
): () => void {
  let version = 0, wantVersion = 0, heard = 0, busy = false, over = false, wsConnected = false, offline = false, t: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(t);
    if (over) return;
    if (wsConnected && !offline) t = setTimeout(look, 120_000);
    else t = setTimeout(look, Date.now() - heard < 20_000 ? 2000 : 4000);
  };
  const look = async () => {
    if (busy || over || document.hidden) return; // coming back to it looks at once
    busy = true; clearTimeout(t);
    try {
      const got = await platform.look(code, version); if (over) return;
      offline = false;
      if (got.version > version) {
        if (got.page) { if (version) heard = Date.now(); onChange({ page: got.page }); }
        version = got.version;
      }
      onChange({ state: "live" });
    } catch (e) {
      if (over) return;
      const { status, wrongKey, message } = e as { status?: number; wrongKey?: boolean; message: string };
      if (status === 404) { over = true; onChange({ state: "ended" }); }
      else if (wrongKey || message.startsWith("not a ")) { over = true; onChange({ state: "bad" }); }
      else { offline = true; onChange({ state: "offline" }); }
    } finally { busy = false; }
    if (!over && !document.hidden && wantVersion > version) { void look(); return; }
    schedule();
  };
  const unwatch = platform.watchView?.(code, {
    onUpdate(got) {
      if (over || got.version <= version) return;
      if (version) heard = Date.now();
      version = got.version;
      if (got.version > wantVersion) wantVersion = got.version;
      offline = false;
      onChange({ page: got.page, state: "live" });
      schedule();
    },
    onVersion(v) {
      if (v > wantVersion) wantVersion = v;
      if (!over && v > version) void look();
    },
    onEnded() {
      if (over) return;
      over = true; clearTimeout(t); onChange({ state: "ended" });
    },
    onState(connected) {
      wsConnected = connected;
      schedule();
    },
  });
  const now = () => { if (!document.hidden) void look(); };
  void look();
  document.addEventListener("visibilitychange", now); addEventListener("online", now);
  return () => { over = true; clearTimeout(t); unwatch?.(); document.removeEventListener("visibilitychange", now); removeEventListener("online", now); };
}

/** Asks again every few seconds while you're looking (docs/SYNC.md, "View-only links"). Nothing is kept or sent. */
function useShared(code: string): { page: SharedPage | null; state: State } {
  const { platform } = useShell(), [page, setPage] = useState<SharedPage | null>(null), [state, setState] = useState<State>("opening");
  useEffect(() => createSharedWatcher(code, platform, (next) => {
    if ("page" in next) setPage(next.page ?? null);
    if (next.state) setState(next.state);
  }), [platform, code]);
  return { page, state };
}

/** Someone else's page, or one line of it. It isn't one of yours, so there's no editor and no timer here. */
export function SharedView({ code }: { code: string }) {
  const s = useShell(), { page, state } = useShared(code), settings = useCore().state.settings;
  // A core of its own, so nothing here can touch your pages.
  const core = useMemo(() => page && createCore({ v: 4, current: "shared", docs: [{ id: "shared", ...page }], settings: { ...settings, hideDone: false } }, { now: Date.now }), [page, settings]);
  const doc = core?.doc("shared") ?? null, L = core && doc ? core.lines(doc) : [], rows = core && doc ? core.rows(doc) : [];
  const keep = () => { if (!page) return; s.newPage(page.kind, page.name || "Shared", page.text); s.say("It’s in your pages now. It’s your own copy."); };
  if (!core || !doc) return (
    <div className="mx-auto w-full max-w-[760px] px-[clamp(16px,4vw,48px)] pt-10 phone:px-4.5">
      <h1 className="text-[22px] font-bold tracking-[-.02em]">{state === "ended" ? "That view-only link has ended" : state === "bad" ? "That link doesn’t open" : state === "offline" ? "Can’t reach it just now" : "Opening…"}</h1>
      <p className="pt-1 text-pretty text-muted">{state === "ended" ? "Ask whoever sent it for a new one." : state === "bad" ? "It may have been cut short." : state === "offline" ? "It opens by itself once there’s a connection." : ""}</p>
      {state !== "opening" && <Button className="mt-4" onClick={() => s.openPage(s.core.state.current)}>Go to your pages</Button>}
    </div>
  );
  return (
    <article className="mx-auto w-full max-w-[940px] px-[clamp(16px,4vw,48px)] pt-3 pb-[calc(var(--bar-bottom)+80px)] phone:px-4.5" aria-label={`${pageName(doc)}, view only`}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-tint/3 py-1.5 pr-1.5 pl-3.5 text-[13px] ring-1 ring-inset ring-line phone:text-[15px]">
        <span className="font-semibold text-ink">View only</span><span role="status" className="min-w-40 flex-1 text-pretty text-muted">{SAYS[state]}</span>
        <Button look="soft" size="pill" onClick={keep}>Keep a copy</Button>
      </div>
      <h1 className="pb-3 text-[28px] leading-tight font-bold tracking-[-.028em] [overflow-wrap:anywhere]">{pageName(doc)}</h1>
      <ShellContext value={{ ...s, core }}>
        <div data-shared className="flex flex-col">
          {L.map((l) => <div key={l.line} className="flex min-h-9 items-baseline gap-4 py-1.5" style={{ paddingLeft: `${Math.max(0, l.ind) * 0.8}em` }}>
            <LineText links doc={doc} line={l.line} className={cn("min-w-0 flex-1 text-[15px]", l.type === "code" && "whitespace-pre-wrap")} />
            {(l.type !== "q" || SHARED_Q[doc.kind].test(l.q ?? "")) && <Says row={rows[l.line]} />}
          </div>)}
        </div>
      </ShellContext>
    </article>
  );
}
/** The questions a shared page can answer. The rest need what's been logged, or a clock, and neither is shared. */
const SHARED_Q = { plan: /^(focus|work|breaks?|rest|total|plan(ned)?|length|duration)$/, project: /^(total|plan(ned)?|estimate)$/ };
/** A line's answer without what's only yours to press, or only true on the sender's side: start times, and pomodoros
 *  logged, which aren't shared. */
function Says({ row }: { row: Row | undefined }) {
  const said = (row?.parts ?? []).flatMap((p) => (p.k === "text" && !["time", "hint", "wait", "early"].includes(p.tone) ? [{ text: p.text.replace(/^0\//, ""), q: p.tone === "question" }] : []));
  return said.length ? <span className="flex max-w-[55%] shrink-0 gap-2.5 text-right text-[13.5px] text-ink-2 nums">{said.map((x, i) => <span key={i} className={x.q ? "font-semibold text-focus-ink" : ""}>{x.text}</span>)}</span> : null;
}
