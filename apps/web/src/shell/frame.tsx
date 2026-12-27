import { IconButton } from "@dynadoro/ui/components/button";
import { Menu, MenuItem, MenuLine, MenuSwitch } from "@dynadoro/ui/components/menu";
import { cn } from "@dynadoro/ui/lib/utils";
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Clock } from "./clock";
import { keyFor } from "./keys";
import { hasMini, Mini } from "./mini";
import { Notes } from "./notes";
import { Sheets, ThumbBar } from "./phone";
import { counting } from "./run-card";
import { useCore, useShell, useStatus } from "./shell";
import { Sidebar, useCurrent } from "./sidebar";
import { useKeyboard, useSize } from "./size";
import { command, useKeys } from "./use-keys";
import { Wins } from "./wins";

/** Something fetched after the page is up. Not React's `lazy`: that holds a new thing back for 300 ms even when its code
 *  has already arrived, and the letters typed after the first ⌘K went to the page instead. */
function later(load: () => Promise<ComponentType>) {
  let C: ComponentType | null = null, coming: Promise<void> | null = null;
  return { get: () => C, fetch: () => (coming ??= load().then((c) => { C = c; }, () => { coming = null; })) };
}
const Palette = later(() => import("./palette").then((m) => m.Palette)), KeysDialog = later(() => import("./keys-dialog").then((m) => m.KeysDialog)), PlanFor = later(() => import("./plan-for").then((m) => m.PlanFor));
/** Drawn from the first time it's asked for, then kept so it can close as well as open. */
function Once({ when, of }: { when: boolean; of: ReturnType<typeof later> }) {
  const [on, set] = useState(false), [, came] = useState(0), C = of.get();
  useEffect(() => { if (when) { set(true); if (!of.get()) void of.fetch().then(() => came((n) => n + 1)); } }, [when, of]);
  return C && (on || when) ? <C /> : null;
}

export function Frame({ children }: { children: ReactNode }) {
  const s = useShell(), core = useCore(), size = useSize(), phone = size === "phone", rail = size === "tablet" || core.state.settings.sideHidden, away = useKeyboard(), u = s.ui.use((x) => x);
  useKeys();
  // Fetched once things are quiet, so they open at once and work offline.
  useEffect(() => { const t = setTimeout(() => { for (const x of [Palette, KeysDialog, PlanFor]) void x.fetch(); }, 600); return () => clearTimeout(t); }, []);
  // Text files dropped anywhere become pages. Everything else the page's own drag and drop deals with.
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      if (!files(e)) return; e.preventDefault();
      const all = [...e.dataTransfer!.files], text = all.filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
      if (!text.length) return s.say("Only Markdown and text files can become pages");
      const r = await s.platform.importFiles(text); if (r.docIds[0]) s.openPage(r.docIds[0]);
    };
    addEventListener("dragover", over); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", over); removeEventListener("drop", drop); };
  }, [s]);
  useEffect(() => {
    const st = document.documentElement.style;
    st.setProperty("--bar-top", phone ? "var(--safe-t)" : "calc(56px + var(--safe-t))"); st.setProperty("--bar-bottom", phone && !away ? "calc(76px + var(--safe-b))" : "0px");
    // iOS leaves fixed things behind the keyboard; Android moves them itself.
    const lift = () => st.setProperty("--kb", `${Math.max(0, Math.round(innerHeight - (visualViewport?.height ?? innerHeight) - (visualViewport?.offsetTop ?? 0)))}px`);
    lift(); visualViewport?.addEventListener("resize", lift); visualViewport?.addEventListener("scroll", lift);
    return () => { visualViewport?.removeEventListener("resize", lift); visualViewport?.removeEventListener("scroll", lift); };
  }, [phone, away]);
  return <>
    {!phone && <Sidebar rail={rail} />}
    <div className={cn("relative min-h-dvh", !phone && (rail ? "pl-15" : "pl-62"))}>
      {phone ? <div aria-hidden="true" className="sticky top-0 z-20 h-(--safe-t) bg-page" /> : <TopBar />}
      <Trouble /><main>{children}</main>
    </div>
    {phone && <ThumbBar away={away} />}
    <Sheets phone={phone} />
    <Notes /><Wins /><Mini />
    <Once when={u.palette} of={Palette} /><Once when={u.keys} of={KeysDialog} /><Once when={!!u.planFor} of={PlanFor} />
  </>;
}
function TopBar() {
  const s = useShell(), core = useCore(), here = useCurrent(), set = core.state.settings, back = s.can(-1), fwd = s.can(1), hidden = here.k === "page";
  return (
    <header className="sticky top-0 z-20 bg-page pt-[var(--safe-t)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-page after:to-transparent">
      <div className="flex h-14 items-center gap-1 px-3">
        <IconButton label={back ? `Back to ${back}` : "Back"} keys={keyFor("back")} disabled={!back} onClick={s.back}><ChevronLeft size={19} /></IconButton>
        <IconButton label={fwd ? `Forward to ${fwd}` : "Forward"} keys={keyFor("forward")} disabled={!fwd} onClick={s.forward}><ChevronRight size={19} /></IconButton>
        <div className="flex min-w-0 flex-1 justify-center px-2"><Chip /></div>
        <IconButton label={hidden ? "Find" : "Search"} keys={keyFor("find")} onClick={s.openFind}><Search size={18} strokeWidth={1.8} /></IconButton>
        <Menu label="View" trigger={<IconButton label="View" className={set.hideDone || set.focusMode ? "text-focus-ink" : ""}><SlidersHorizontal size={18} strokeWidth={1.8} /></IconButton>}>
          <MenuSwitch name="Hide done lines" sub="Checked lines leave the page" keys={keyFor("hideDone")} on={set.hideDone} onChange={(on) => s.run({ do: "hideDone", on })} />
          <MenuSwitch name="Focus mode" sub="Dims all but the running step" keys={keyFor("focusMode")} on={set.focusMode} onChange={(on) => s.run({ do: "focusMode", on })} />
          <MenuLine />
          {hasMini() && <MenuItem name="Mini timer" sub="Floats above other windows" keys={keyFor("mini")} onPick={() => command(s, "mini")} />}
          <MenuItem name="Go to anything" keys={keyFor("palette")} onPick={() => command(s, "palette")} /><MenuItem name="Keyboard shortcuts" keys={keyFor("keys")} onPick={() => command(s, "keys")} />
        </Menu>
      </div>
    </header>
  );
}
/** The run, when its line isn't in front of you. */
function Chip() {
  const s = useShell(), core = useCore(), r = core.run(), here = useCurrent(), seen = s.ui.use((u) => u.runSeen), on = here.k === "page" && here.id === r?.docId;
  if (!r || r.phase === "done" || (on && seen)) return null;
  const rest = r.isBreak || r.won, live = counting(r);
  return (
    <button type="button" title={`Go to the running line  ${keyFor("show")}`} onClick={() => s.goToRun()} className="flex h-8 max-w-100 min-w-0 animate-rise items-center gap-2 rounded-full bg-raised pr-3.5 pl-3 text-[13px] text-ink-2 ring-1 ring-line-hi transition-colors hover:text-ink touch:h-11">
      <span className={cn("size-1.75 shrink-0 rounded-full", rest ? "bg-rest-a" : "bg-focus-b", live && !r.paused && "animate-dot")} />{live && <Clock className={cn("font-semibold", rest ? "text-rest-ink" : "text-focus-ink")} />}<span className="truncate">{live ? r.title : `${r.title} is ready`}</span>{!on && <span className="max-w-32 shrink-0 truncate text-muted">{r.docName}</span>}
    </button>
  );
}
/** Only when writing is at risk or sync needs something: what's wrong, and what to do about it. */
function Trouble() {
  const s = useShell(), st = useStatus();
  const t = st.storage === "full" ? { text: "This browser is out of space, so new writing isn’t being saved.", label: "Export your pages", run: () => void s.platform.exportPages() }
    : st.storage === "memory" ? { text: "This window doesn’t keep anything: your pages go when it closes.", label: "Export your pages", run: () => void s.platform.exportPages() }
    : st.sync.state === "locked" ? { text: "Not syncing yet. This device needs your recovery key.", label: "Enter it", run: () => s.openSettings("sync") }
    : st.sync.state === "error" && st.online ? { text: st.sync.error ?? "Sync isn’t getting through. Your pages are safe here.", label: "Look", run: () => s.openSettings("sync") } : null;
  if (!t) return null;
  return <div role="alert" className="mx-auto mt-3 mb-1 flex w-[min(844px,calc(100%-32px))] flex-wrap items-center gap-x-3 rounded-lg bg-over/8 px-4 py-2 text-[13.5px] ring-1 ring-inset ring-over/25 phone:mt-2 phone:text-[15px]"><span className="flex-1 text-pretty">{t.text}</span><button type="button" onClick={t.run} className="font-semibold text-over underline-offset-2 hover:underline touch:min-h-11">{t.label}</button></div>;
}
