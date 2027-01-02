import { IconButton } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { AskChip, useAskAway } from "./ask";
import { Clock } from "./clock";
import { keyFor } from "./keys";
import { later, Once, Soon } from "./later";
import { Mini } from "./mini";
import { Notes } from "./notes";
import { ThumbBar } from "./phone";
import { counting } from "./run-card";
import { useCore, useShell, useStatus } from "./shell";
import { Brand, Sidebar, useCurrent } from "./sidebar";
import { mapRoom, useKeyboard, useKeyRow, useSize } from "./size";
import { PALETTE_FIELD, useKeys } from "./use-keys";
import { Wins } from "./wins";

const Palette = later(() => import("./palette").then((m) => m.Palette)), KeysDialog = later(() => import("./keys-dialog").then((m) => m.KeysDialog)), PlanFor = later(() => import("./plan-for").then((m) => m.PlanFor)), Sheets = later(() => import("./sheets").then((m) => m.Sheets)), SideOver = later(() => import("./side-menu").then((m) => m.SideOver)), ViewMenu = later(() => import("./menus").then((m) => m.ViewMenu)), MapView = later(() => import("./map").then((m) => m.MapView));
export function Frame({ children }: { children: ReactNode }) {
  const s = useShell(), core = useCore(), size = useSize(), phone = size === "phone", rail = size === "tablet" || core.state.settings.sideHidden, keys = useKeyRow(), up = useKeyboard(), away = up || keys > 0, u = s.ui.use((x) => x);
  useKeys();
  // Fetched once things are quiet, so they open at once and work offline.
  useEffect(() => { const t = setTimeout(() => { for (const x of [Sheets, SideOver, Palette, KeysDialog, PlanFor, MapView]) void x.fetch(); }, 600); return () => clearTimeout(t); }, []);
  // Text files dropped anywhere become pages. Everything else the page's own drag and drop deals with.
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      if (!files(e)) return; e.preventDefault();
      await s.importFiles([...e.dataTransfer!.files]);
    };
    addEventListener("dragover", over); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", over); removeEventListener("drop", drop); };
  }, [s]);
  useEffect(() => {
    const st = document.documentElement.style;
    st.setProperty("--bar-top", phone ? "var(--safe-t)" : "calc(56px + var(--safe-t))"); st.setProperty("--bar-bottom", phone && !away ? "calc(76px + var(--safe-b))" : "0px"); st.setProperty("--keys", `${keys}px`);
    // iOS leaves fixed things behind the keyboard; Android moves them itself.
    const lift = () => st.setProperty("--kb", `${Math.max(0, Math.round(innerHeight - (visualViewport?.height ?? innerHeight) - (visualViewport?.offsetTop ?? 0)))}px`);
    lift(); visualViewport?.addEventListener("resize", lift); visualViewport?.addEventListener("scroll", lift);
    return () => { visualViewport?.removeEventListener("resize", lift); visualViewport?.removeEventListener("scroll", lift); };
  }, [phone, away, keys]);
  return <>
    {!phone && !u.map && <Sidebar rail={rail} />}
    <div className={cn("relative min-h-dvh", !phone && !u.map && (rail ? "pl-15" : "pl-66"))}>
      {phone ? <div aria-hidden="true" className="sticky top-0 z-20 h-(--safe-t) bg-page" /> : <TopBar brand={u.map} />}
      <Trouble /><main>{u.map ? <TheMap /> : children}</main>
    </div>
    {phone && <ThumbBar away={away} />}
    <Notes /><Wins /><Mini />
    <Once when={!!u.sheet} of={Sheets} close={() => s.ui.set({ sheet: null })} /><Once when={u.palette} of={Palette} field={PALETTE_FIELD} close={() => s.ui.set({ palette: false })} />
    <Once when={u.keys} of={KeysDialog} close={() => s.ui.set({ keys: false })} /><Once when={!!u.planFor} of={PlanFor} close={() => s.ui.set({ planFor: null })} />
    <Once when={!u.sheet && (!!u.side || !!u.folders || u.newPlan)} of={SideOver} close={() => s.ui.set({ side: null, folders: null, newPlan: false })} />
  </>;
}
/** In place of where you were, until you go somewhere or close it. */
function TheMap() {
  const s = useShell(), [, came] = useState(0), C = MapView.get();
  useEffect(() => {
    let here = true; if (!MapView.get()) void MapView.fetch().then((ok) => { if (!here) return; if (ok) came(1); else { s.setMap(false); s.say("That didn’t open. Check your connection and try again", undefined, 5000); } });
    const narrow = () => { if (!mapRoom.matches) s.setMap(false); }; mapRoom.addEventListener("change", narrow); return () => { here = false; mapRoom.removeEventListener("change", narrow); };
  }, [s]);
  return C ? <C /> : <div className="h-[50dvh]" />;
}
function TopBar({ brand }: { brand?: boolean }) {
  const s = useShell(), core = useCore(), here = useCurrent(), set = core.state.settings, back = s.can(-1), fwd = s.can(1), hidden = here.k === "page";
  return (
    <header className="sticky top-0 z-20 bg-page pt-[var(--safe-t)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-page after:to-transparent">
      <div className="flex h-14 items-center gap-1 px-3">
        {brand && <span className="mr-4 ml-2"><Brand /></span>}
        <IconButton label={back ? `Back to ${back}` : "Back"} keys={keyFor("back")} disabled={!back} onClick={s.back}><ChevronLeft size={19} /></IconButton>
        <IconButton label={fwd ? `Forward to ${fwd}` : "Forward"} keys={keyFor("forward")} disabled={!fwd} onClick={s.forward}><ChevronRight size={19} /></IconButton>
        <div className="flex min-w-0 flex-1 justify-center gap-2 px-2"><Chip /><AskChip /></div>
        <IconButton label={hidden ? "Find" : "Search"} keys={keyFor("find")} onClick={s.openFind}><Search size={18} strokeWidth={1.8} /></IconButton>
        <Soon of={ViewMenu} ids={["view"]} now={() => <IconButton label="View" className={set.hideDone || set.focusMode ? "text-focus-ink" : ""} onClick={() => s.ui.set({ menu: "view" })}><SlidersHorizontal size={18} strokeWidth={1.8} /></IconButton>} />
      </div>
    </header>
  );
}
/** The run, when its line isn't in front of you. */
function Chip() {
  const ask = useAskAway(), s = useShell(), core = useCore(), r = core.run(), here = useCurrent(), seen = s.ui.use((u) => u.runSeen), on = here.k === "page" && here.id === r?.docId;
  if (!r || r.phase === "done" || (on && seen)) return null;
  const rest = r.isBreak || r.won, live = counting(r);
  return (
    <button type="button" title={`Go to the running line  ${keyFor("show")}`} onClick={() => s.goToRun()} className="flex h-8 max-w-100 min-w-0 animate-rise items-center gap-2 rounded-full bg-raised pr-3.5 pl-3 text-[13px] text-ink-2 ring-1 ring-line-hi transition-colors hover:text-ink touch:h-11">
      <span className={cn("size-1.75 shrink-0 rounded-full", rest ? "bg-rest-a" : "bg-focus-b", live && !r.paused && "animate-dot")} />{live && <Clock className={cn("font-semibold", rest ? "text-rest-ink" : "text-focus-ink")} />}<span className="truncate">{live ? r.title : `${r.title} is ready`}</span>{!on && !ask && <span className="max-w-32 shrink-0 truncate text-muted">{r.docName}</span>}
    </button>
  );
}
/** Only when writing is at risk or sync needs something: what's wrong, and what to do about it. */
function Trouble() {
  const s = useShell(), st = useStatus();
  const t = st.storage === "full" ? { text: "This browser is out of space or can’t save just now, so new writing isn’t being kept.", label: "Export your pages", run: () => void s.platform.exportPages() }
    : st.storage === "memory" ? { text: "This window doesn’t keep anything: your pages go when it closes.", label: "Export your pages", run: () => void s.platform.exportPages() }
    : st.sync.state === "locked" ? { text: "Not syncing yet. This device needs your recovery key.", label: "Enter it", run: () => s.openSettings("sync") }
    : st.sync.state === "error" && st.online ? { text: "Sync isn’t getting through. Your pages are safe here.", label: "Look", run: () => s.openSettings("sync") } : null;
  if (!t) return null;
  return <div role="alert" className="mx-auto mt-3 mb-1 flex w-[min(844px,calc(100%-32px))] flex-wrap items-center gap-x-3 rounded-lg bg-over/8 px-4 py-2 text-[13.5px] ring-1 ring-inset ring-over/25 phone:mt-2 phone:text-[15px]"><span className="flex-1 text-pretty">{t.text}</span><button type="button" onClick={t.run} className="font-semibold text-over underline-offset-2 hover:underline touch:min-h-11">{t.label}</button></div>;
}
