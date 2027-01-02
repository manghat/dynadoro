import { Days, type Settings, type StarterTag } from "@dynadoro/core";
import { Button, IconButton } from "@dynadoro/ui/components/button";
import { Finder, Found, FoundBlock, Group, Row, Section, Segments, Slider, SwitchRow, useFound } from "@dynadoro/ui/components/settings";
import { cn } from "@dynadoro/ui/lib/utils";
import { ArrowUp, ChevronLeft, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FONTS, isTagName, TAG_COLORS } from "./look";
import { keyFor } from "./keys";
import { pageName } from "./places";
import type { SettingsSection } from "./ports";
import { useCore, useShell } from "./shell";
import { touch, useSize, useTouch } from "./size";

const SECTIONS: [SettingsSection, string][] = [["timer", "Timer"], ["days", "Plans"], ["sound", "Sound"], ["look", "Appearance"], ["writing", "Writing"], ["pages", "Pages"], ["sync", "Sync"], ["device", "This device"]];
const SOUNDS = [["bowl", "Bowl", "Low and slow"], ["kalimba", "Kalimba", "Bright and wooden"], ["glass", "Glass", "Clear and light"], ["tide", "Tide", "A soft swell"], ["off", "Off", "No sound"]] as const;
const FIELD = "rounded-sm bg-transparent px-1.5 py-1 outline-none ring-1 ring-inset ring-transparent transition-shadow hover:ring-line focus:ring-focus-b/50";

export function SettingsView({ section }: { section?: SettingsSection }) {
  const s = useShell(), core = useCore(), set = core.state.settings, { SyncSettings, DeviceSettings, PagesSettings } = s.platform, [reading, read] = useState<SettingsSection>(section ?? "timer"), jumped = useRef<string | undefined>(undefined), asked = useRef<SettingsSection | null>(null), field = useRef<HTMLInputElement>(null), [typed, setTyped] = useState(""), q = typed.trim(), phone = useSize() === "phone";
  const put = <K extends keyof Settings>(k: K) => (v: Settings[K]) => { s.set({ [k]: v } as Partial<Settings>); };
  const jump = (id: SettingsSection, smooth = true) => { asked.current = id; document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" }); };
  // From the top each time, which is also where clearing it leaves you.
  const search = (v: string) => { setTyped(v); asked.current = null; read("timer"); scrollTo(0, 0); };
  useEffect(() => { if (!touch()) field.current!.focus({ preventScroll: true }); }, []);
  // Sync's and this device's rows come a moment later: stay at the section while the page grows, until you do something.
  useEffect(() => {
    if (!section || jumped.current === section) return; jumped.current = section; setTyped("");
    const grown = new ResizeObserver(() => jump(section, false)), acts = ["wheel", "touchstart", "pointerdown", "keydown"];
    const stop = () => { grown.disconnect(); clearTimeout(t); for (const a of acts) removeEventListener(a, stop, true); }, t = setTimeout(stop, 10_000);
    grown.observe(document.getElementById(`set-${section}`)!.parentElement!); for (const a of acts) addEventListener(a, stop, { capture: true, passive: true });
    return stop;
  }, [section]);
  useEffect(() => {
    const mark = () => { let cur = SECTIONS[0]![0]; for (const [id] of SECTIONS) if ((document.getElementById(`set-${id}`)?.getBoundingClientRect().top ?? 1e9) < 190) cur = id; if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = asked.current ?? "device"; read(cur); };
    // The last ones can't all reach the top on a tall screen. The one you asked for is the one, until you scroll yourself.
    const own = () => { asked.current = null; };
    addEventListener("scroll", mark, { passive: true }); for (const a of ["wheel", "touchmove", "keydown"]) addEventListener(a, own, { passive: true });
    return () => { removeEventListener("scroll", mark); for (const a of ["wheel", "touchmove", "keydown"]) removeEventListener(a, own); };
  }, []);
  // Sideways only, by hand: `scrollIntoView` nudges the page as well.
  useEffect(() => { const b = document.getElementById(`nav-${reading}`), bar = b?.parentElement; if (!b || !bar) return; const x = b.getBoundingClientRect(), y = bar.getBoundingClientRect(); bar.scrollLeft += x.left + x.width / 2 - y.left - y.width / 2; }, [reading]);
  const early = set.earlyFinish === "roll" ? "roll" : "won";
  return (
    // Esc clears the search, then closes Settings. A dialog opened from a row has its own Esc.
    <div onKeyDown={(e) => { if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node) || !(typed || e.target === field.current)) return; e.preventDefault(); if (typed) search(""); else s.closePlace(); }} className="mx-auto w-full max-w-[720px] px-[clamp(16px,4vw,48px)] pt-3 pb-[calc(var(--bar-bottom)+35vh)] phone:px-4.5">
      <header className="flex items-center justify-between gap-4"><h1 className="text-[28px] leading-tight font-bold tracking-[-.028em] phone:text-[30px]">Settings</h1><Button title="Back to the page  Esc" onClick={s.closePlace}>Done</Button></header>
      <label className="relative mt-3 mb-1 block"><Search size={15} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input ref={field} id="set-find" aria-label="Search settings" placeholder="Search settings" value={typed} spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off" enterKeyHint="search" onChange={(e) => search(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && touch()) e.currentTarget.blur(); }}
          className="h-9 w-full rounded-md bg-panel pr-3 pl-9 text-[14px] ring-1 ring-line-hi outline-none placeholder:text-muted focus:ring-focus-b/50 touch:h-11 touch:text-[16px]" /></label>
      <nav aria-label="Settings sections" hidden={!!q} className="sticky top-(--bar-top) z-10 -mx-2 mt-1 flex items-center border-b border-line bg-page py-2">
        {phone && <IconButton label="Back to the page" onClick={s.closePlace}><ChevronLeft size={22} /></IconButton>}<div className="no-bar flex min-w-0 flex-1 gap-0.5 overflow-x-auto px-1">
        {SECTIONS.map(([id, name]) => <button key={id} id={`nav-${id}`} type="button" aria-current={reading === id ? "true" : undefined} onClick={() => jump(id)} className="shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium text-muted transition-colors hover:text-ink aria-[current]:bg-panel-hi aria-[current]:text-ink touch:h-11 touch:px-4 touch:text-[15px]">{name}</button>)}</div>
      </nav>
      <Finder q={q} className="[&>section]:scroll-mt-10">
        <Section id="set-timer" title="Timer" sub="How long blocks run, and what happens between them.">
          <div className="grid grid-cols-4 gap-2 empty:hidden phone:grid-cols-2">
            <Length name="Focus" find="pomodoro length minutes duration" unit="min" value={set.pomo} min={1} max={180} onChange={put("pomo")} /><Length name="Short break" find="rest length minutes" unit="min" value={set.short} min={1} max={60} onChange={put("short")} />
            <Length name="Long break" find="rest length minutes" unit="min" value={set.long} min={1} max={90} onChange={put("long")} /><Length name="Long break every" unit="pomodoros" value={set.longEvery} min={2} max={12} onChange={put("longEvery")} />
          </div>
          <Group>
            <SwitchRow name="Start breaks automatically" sub="A break begins the moment focus ends." on={set.autoBreak} onChange={put("autoBreak")} />
            <Row stack name="The next focus block" find="waits away starts on its own automatically" sub={set.startNext === "away" ? "In a browser it can only tell you were away if the computer slept." : set.startNext === "auto" ? "The plan runs itself, block after block." : "Every focus block waits for you. Breaks still start on their own."}><Segments label="The next focus block" value={set.startNext} options={[["ask", "Always waits"], ["away", "Waits if I’m away"], ["auto", "Starts on its own"]]} onChange={put("startNext")} /></Row>
            <Row name="When you finish early" find="keep the time roll on" sub={early === "roll" ? "The next step starts now." : "The plan keeps its times."}><Segments label="When you finish early" value={early} options={[["won", "Keep the time"], ["roll", "Roll on"]]} onChange={put("earlyFinish")} /></Row>
            <Row name="Focus mode when a run starts" sub="Dims everything but the running step."><Segments label="Focus mode when a run starts" value={set.focusStart ?? "last"} options={[["last", "As last time"], ["on", "Always"], ["off", "Never"]]} onChange={put("focusStart")} /></Row>
          </Group>
        </Section>
        <Section id="set-days" title="Plans" sub="What a day holds, and the lists you plan on.">
          <div className="grid grid-cols-4 gap-2 empty:hidden phone:grid-cols-2"><Length name="A day holds" find="capacity room" unit="pomodoros" value={set.dayRoom} min={1} max={24} onChange={put("dayRoom")} /></div>
          <Group>
            <Row stack name="Days you work" find="weekend week off" sub="Any single day can hold more or less: use + and − in Ahead."><span role="group" aria-label="Days you work" className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5, 6, 0].map((n) => { const off = set.daysOff.includes(n); return <Button key={n} size="pill" aria-pressed={!off} aria-label={`Work on ${Days.DOWL[n]}`} className="aria-[pressed=false]:opacity-50 aria-pressed:bg-focus-b/12 aria-pressed:ring-focus-b/45 touch:min-h-11" onClick={() => put("daysOff")(off ? set.daysOff.filter((x) => x !== n) : [...set.daysOff, n].sort())}>{Days.DOW[n]}</Button>; })}</span></Row>
            <Row name="Ahead opens with" find="days week runway"><Segments label="Ahead opens with" value={set.aheadView} options={[["days", "Days"], ["week", "Week"], ["runway", "Runway"]]} onChange={put("aheadView")} /></Row>
          </Group>
          <Lists />
        </Section>
        <Section id="set-sound" title="Sound" sub="What you hear when a block ends, and behind you while you work.">
          <Found find={`Chime sound alarm bell notification ${SOUNDS.map(([, n]) => n).join(" ")}`}><Pick label="Chime" value={set.sound} options={SOUNDS.map(([id, n, d]) => [id, <><b className="font-medium">{n}</b><span className="text-[12px] text-muted phone:text-[13px]">{d}</span></>])} onChange={(v) => { put("sound")(v); s.platform.preview({ sound: v }); }} className="grid-cols-5 phone:grid-cols-2" /></Found>
          <Group>
            <Row name="Focus ambience" find="brown noise rain waves background" sub="Plays during focus blocks only."><Segments label="Focus ambience" value={set.ambience} options={[["off", "Off"], ["brown", "Brown noise"], ["rain", "Rain"], ["waves", "Waves"]]} onChange={(v) => { put("ambience")(v); s.platform.preview({ ambience: v }); }} /></Row>
            <Row name="Volume"><Slider label="Volume" value={set.volume} min={0} max={100} onChange={put("volume")} onDone={() => s.platform.preview({ sound: set.sound })} /></Row>
            <SwitchRow name="Gentle heads-up" sub="A soft tone one minute before a block ends." on={set.warn} onChange={put("warn")} />
          </Group>
        </Section>
        <Section id="set-look" title="Appearance" sub="The colours, and the type your plans are written in.">
          <Found find={`Typeface font type ${FONTS.map((f) => `${f.name} ${f.sub}`).join(" ")}`}><Pick label="Typeface" value={set.font as "mono"} options={FONTS.map((f) => [f.id, <><b className="truncate text-[16px]" style={{ fontFamily: f.stack, fontWeight: set.edWeight, fontVariationSettings: `"ROND" ${set.alloRound}` }}>Write copy - 45</b><span className="text-[12px] text-muted phone:text-[13px]">{f.name} · {f.sub}</span></>])} onChange={put("font")} className="grid-cols-3 phone:grid-cols-1" /></Found>
          <Group>
            <Row name="Theme" find="dark light mode system colour color"><Segments label="Theme" value={set.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={put("theme")} /></Row>
            <Row name="Cursor" find="caret block hollow bar underline"><Segments label="Cursor" value={set.caret} options={[["block", "Block"], ["hollow", "Hollow"], ["bar", "Bar"], ["underline", "Underline"]]} onChange={put("caret")} /></Row>
            <Row name="Line spacing" find="compact regular airy"><Segments label="Line spacing" value={set.edSpacing} options={[["compact", "Compact"], ["regular", "Regular"], ["airy", "Airy"]]} onChange={put("edSpacing")} /></Row>
            <Row name="Weight" sub="Light to bold"><Slider label="Weight" value={set.edWeight} min={300} max={700} step={10} onChange={put("edWeight")} /></Row>
            {set.font === "allo" && <Row name="Roundness" sub="Sharp to soft"><Slider label="Roundness" value={set.alloRound} min={0} max={100} onChange={put("alloRound")} /></Row>}
            <Row name="Letter spacing" sub="Tight to loose"><Slider label="Letter spacing" value={set.edTrack} min={-4} max={10} onChange={put("edTrack")} /></Row>
          </Group>
        </Section>
        <Section id="set-writing" title="Writing" sub="What stays on the page, and the tags offered as you type.">
          <Group><SwitchRow name="Hide done lines" find="completed checked finished" sub="Checked lines and finished branches leave the page. They’re still there." on={set.hideDone} onChange={(on) => s.run({ do: "hideDone", on })} /><SwitchRow name="Show unused tags in the sidebar" sub="Faintly, so you can see what’s there." on={set.tagStarters !== false} onChange={put("tagStarters")} /></Group>
          <Tags />
        </Section>
        <Section id="set-pages" title="Pages" sub="Getting them in and out.">
          <Group>
            {PagesSettings && <PagesSettings />}
            <Row name="Markdown files" sub="Each imported file becomes a page."><span className="flex gap-2"><ImportButton /><Button onClick={() => void s.platform.exportPages()}>Export all</Button></span></Row>
          </Group>
        </Section>
        <Section id="set-sync" title="Sync" sub="Keep your devices in step. Everything works without it."><FoundBlock find="Sync account sign in log in google recovery key server subscription price cloud backup"><SyncSettings /></FoundBlock></Section>
        <Section id="set-device" title="This device" sub="What works here, and what this browser needs from you."><FoundBlock find="This device notifications alerts install app home screen awake offline storage"><DeviceSettings /></FoundBlock></Section>
      </Finder>
    </div>
  );
}
/** A number you type over. Out-of-range or half-typed values aren't kept, and leaving the field shows what is. */
function Length({ name, unit, find, value, min, max, onChange }: { name: string; unit: string; find?: string; value: number; min: number; max: number; onChange(v: number): void }) {
  const [text, edit] = useState<string | null>(null);
  if (!useFound(name, unit, find)) return null;
  return (
    <label data-row className="flex cursor-text flex-col gap-0.5 rounded-lg bg-tint/3 px-3.5 py-2.5 ring-1 ring-inset ring-line transition-colors focus-within:bg-focus-b/6 focus-within:ring-focus-b/55 hover:bg-tint/6">
      <span className="truncate text-[12px] text-muted phone:text-[13.5px]">{name}</span>
      <span className="flex items-baseline gap-1.5"><input inputMode="numeric" value={text ?? value} onFocus={(e) => e.target.select()} onBlur={() => edit(null)} style={{ width: `${Math.max(1, String(text ?? value).length) + 0.3}ch` }}
        onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, 3); edit(t); if (+t >= min && +t <= max) onChange(+t); }} onKeyDown={(e) => { const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0; if (d) { e.preventDefault(); edit(null); onChange(Math.min(max, Math.max(min, value + d))); } else if (e.key === "Enter") e.currentTarget.blur(); }}
        className="bg-transparent text-[22px]! font-semibold tracking-[-.01em] outline-none nums" /><span className="truncate text-[12px] text-muted phone:text-[13.5px]">{unit}</span></span>
    </label>
  );
}
function Pick<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange(v: T): void; className?: string }) {
  return (
    <div data-row role="radiogroup" aria-label={label} className={cn("grid gap-2", className)}>
      {options.map(([id, body]) => <label key={id} className="relative flex min-w-0 flex-col gap-0.5 rounded-lg bg-tint/3 px-3.5 py-2.5 ring-1 ring-inset ring-line transition-colors hover:bg-tint/6 has-checked:bg-focus-b/8 has-checked:ring-focus-b/55 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-b"><input type="radio" name={label} checked={value === id} onClick={() => { if (value === id) onChange(id); }} onChange={() => onChange(id)} className="absolute inset-0 size-full cursor-default opacity-0" />{body}</label>)}
    </div>
  );
}
const Cap = ({ children, sub }: { children: ReactNode; sub: ReactNode }) => <div data-row className="flex flex-wrap items-baseline justify-between gap-x-3 px-0.5 pt-3"><h3 className="font-medium">{children}</h3><span className="text-[12.5px] text-muted phone:text-[14px]">{sub}</span></div>;
/** A name that's kept when you leave it, and goes back to what it was if it can't be used. */
function Kept({ value, label, keep, className, placeholder }: { value: string; label: string; keep(v: string): boolean; className?: string; placeholder?: string }) {
  const [bad, setBad] = useState(0);
  return <input key={`${value}:${bad}`} defaultValue={value} aria-label={label} placeholder={placeholder} spellCheck={false} autoComplete="off" autoCapitalize="off" className={cn(FIELD, !!bad && "animate-shake", className)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.preventDefault(); e.currentTarget.value = value; e.currentTarget.blur(); } }} onBlur={(e) => { const v = e.target.value.trim(); if (v !== value && !keep(v)) setBad((n) => n + 1); }} />;
}
function Lists() {
  const s = useShell(), core = useCore(), touch = useTouch(), list = core.state.settings.planFor, put = (planFor: typeof list) => s.set({ planFor }), docs = core.state.docs;
  const of = (x: { name: string; id?: string }) => docs.find((d) => d.id === x.id) ?? docs.find((d) => d.kind === "plan" && pageName(d).toLowerCase() === x.name.toLowerCase());
  const spare = docs.filter((d) => d.kind === "plan" && !list.some((x) => of(x) === d));
  return <Found find={`Your plans where a step can be sent plan for today someday list ${list.map((x) => x.name).join(" ")}`}>
    <Cap sub={touch ? "Where a step can be sent" : `Where ${keyFor("planFor")} sends a step`}>Your plans</Cap>
    <Group>
      {list.map((x, i) => <div key={`${x.id}:${x.name}`} className="flex items-center gap-1 py-1.5">
        <Kept label="List name" value={x.name} className="min-w-0 flex-1 font-medium" keep={(v) => { const d = of(x); if (!v || docs.some((p) => p !== d && pageName(p).toLowerCase() === v.toLowerCase())) return false; if (d) core.dispatch({ do: "rename", docId: d.id, name: v }); put(list.map((y, j) => (j === i ? { ...y, name: v } : y))); return true; }} />
        <IconButton small label={`Move ${x.name} up`} disabled={!i} onClick={() => { const l = [...list]; [l[i - 1], l[i]] = [l[i]!, l[i - 1]!]; put(l); }}><ArrowUp size={15} /></IconButton>
        <IconButton small label={`Take ${x.name} off this list. The page stays`} onClick={() => put(list.filter((_, j) => j !== i))}><X size={15} /></IconButton>
      </div>)}
      <div className="flex flex-wrap gap-2 py-2.5">{spare.map((d) => <Button key={d.id} size="pill" onClick={() => put([...list, { name: pageName(d), id: d.id }])}>Add {pageName(d)}</Button>)}<Button size="pill" onClick={() => { let n = 1, name = "List"; while (docs.some((d) => pageName(d) === name) || list.some((x) => x.name === name)) name = `List ${++n}`; put([...list, { name }]); }}>Add a new list</Button></div>
    </Group>
  </Found>;
}
function Tags() {
  const s = useShell(), list = useCore().state.settings.tags, put = (tags: StarterTag[]) => s.set({ tags }), edit = (i: number, p: Partial<StarterTag>) => put(list.map((t, j) => (j === i ? { ...t, ...p } : t)));
  return <Found find={`Tags offered when you type # colour color ${list.map((t) => `#${t.name} ${t.hint}`).join(" ")}`}>
    <Cap sub={<>Offered when you type <b className="text-tag">#</b></>}>Tags</Cap>
    <Group>
      {list.map((t, i) => <div key={t.name} data-t={t.name} className="flex flex-wrap items-center gap-x-1 py-1.5">
        <button type="button" title="Next colour" aria-label={`Colour of #${t.name}: ${t.color}. Change it`} onClick={() => edit(i, { color: TAG_COLORS[(TAG_COLORS.indexOf(t.color) + 1) % TAG_COLORS.length]! })} className="grid size-8 place-items-center rounded-sm touch:size-11"><span className="size-3.5 rounded-full bg-tag ring-3 ring-tag/18" /></button>
        <span className="flex items-center font-mono text-[13px] text-tag phone:text-[15px]">#<Kept label="Tag name" value={t.name} className="w-[13ch] pl-0.5" keep={(v) => { const n = v.replace(/^#+/, "").toLowerCase(); if (!isTagName(n) || list.some((x, j) => j !== i && x.name === n)) return false; edit(i, { name: n }); return true; }} /></span>
        <Kept label={`What #${t.name} is for`} placeholder="What it’s for" value={t.hint} className="min-w-0 flex-1 text-[13px] text-ink-2 phone:order-last phone:basis-full phone:pl-11" keep={(v) => { edit(i, { hint: v.slice(0, 120) }); return true; }} />
        <IconButton small label={`Take #${t.name} off the list`} onClick={() => { put(list.filter((_, j) => j !== i)); s.say(`#${t.name} is off the list. Your pages keep it.`, { label: "Undo", run: () => put(list) }); }} className="phone:ml-auto"><X size={15} /></IconButton>
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5"><Button size="pill" onClick={() => { let n = 1, name = "new"; while (list.some((t) => t.name === name)) name = `new${++n}`; put([...list, { name, hint: "", color: "violet" }]); }}>Add a tag</Button><span className="text-[12.5px] text-muted phone:text-[14px]">Renaming one here doesn’t change your pages.</span></div>
    </Group>
  </Found>;
}
function ImportButton() {
  const s = useShell(), el = useRef<HTMLInputElement>(null);
  return <><input ref={el} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple hidden onChange={async (e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) await s.importFiles(files); }} /><Button onClick={() => el.current?.click()}>Import</Button></>;
}
