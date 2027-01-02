import { cutDates, readDates, writeDates, type Doc } from "@dynadoro/core";
import { Button, IconButton, Kbd } from "@dynadoro/ui/components/button";
import { cn } from "@dynadoro/ui/lib/utils";
import { ArrowLeft, ChevronDown, ChevronUp, Ellipsis, Play, Search, Share, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MentionPerson, PeerPresence } from "./ports";
import { CameDue, DueChip, FreshDay, LineDates } from "./due";
import { Guide } from "./guide";
import { keyFor } from "./keys";
import { later, Soon } from "./later";
import { LineButton } from "./line";
import { pageName } from "./places";
import { Actions } from "./run-card";
import { useCore, useShell, useStatus } from "./shell";
import { useSize, useTouch } from "./size";
import { TryList } from "./try-list";

const PageMenus = later(() => import("./menus").then((m) => m.PageMenus)), ShareMenu = later(() => import("./menus").then((m) => m.ShareMenu));
const NOOP_SUB = () => () => {};
const EMPTY_PEERS: PeerPresence[] = [];
const EMPTY_MENTIONS: MentionPerson[] = [];

export function PageView({ id, at, tag }: { id: string; at?: string; tag?: string }) {
  const s = useShell(), core = useCore(), size = useSize(), phone = size === "phone", touch = useTouch(), doc = core.doc(id), find = s.ui.use((u) => u.find);
  const run = core.run(), mine = run?.docId === id ? run : null, Ledger = s.Ledger, was = useRef(at), name = useRef<string | null>(null), gone = !doc;

  // The address says where you are. Going somewhere sets the page's zoom; a zoom made in the page (or a line renamed
  // while it's open) is followed back into the address.
  useLayoutEffect(() => {
    const d = core.doc(id); if (!d) return s.lost(id, name.current);
    name.current = pageName(d);
    if (core.state.current !== id) core.dispatch({ do: "select", docId: id });
    was.current = at;
    if ((d.zoom ?? undefined) !== at) core.dispatch({ do: "zoom", docId: id, key: at && core.lines(d).some((l) => l.key === at) ? at : null });
    s.settle();
  }, [s, core, id, at, tag, gone]);
  const zoom = doc?.zoom ?? undefined;
  useEffect(() => {
    // On arrival this runs with the zoom from before the effect above set it: following that would add a step to go back over.
    if (!doc || zoom === was.current || (core.doc(id)?.zoom ?? undefined) !== zoom) return;
    const renamed = !!was.current && !core.lines(doc).some((l) => l.key === was.current);
    // One that came from another device isn't somewhere you went: no step to go back over, and nothing moves under your hands.
    const quiet = renamed || s.zoomCame(id);
    was.current = zoom; s.openPage(id, { at: zoom ?? null, tag, replace: quiet, keep: quiet });
  }, [zoom, doc, core, s, id, tag]);
  const peers = useSyncExternalStore(s.platform.presence?.subscribe ?? NOOP_SUB, () => s.platform.presence?.peers(id) ?? EMPTY_PEERS);
  const mentions = useSyncExternalStore(s.platform.mentions?.subscribe ?? NOOP_SUB, () => s.platform.mentions?.people(id) ?? EMPTY_MENTIONS);
  const reportHere = () => {
    if (!s.platform.presence) return;
    const d = core.doc(id);
    if (!d) return;
    const line = s.ledger.current?.activeLine?.() ?? -1;
    const words = line >= 0 ? (d.text.split("\n")[line] ?? "").trim() : "";
    s.platform.presence.setLine(id, line, words);
  };
  // Looking for something on one page isn't looking for it on the next.
  useEffect(() => () => { s.ui.set({ find: null }); }, [s, id]);
  useEffect(() => { s.platform.mentions?.setViewing(id); reportHere(); return () => { s.platform.mentions?.setViewing(null); s.platform.presence?.setAway(id); }; }, [s, id]);
  const seen = () => { const r = core.run(), on = !!r && r.docId === id && r.line >= 0 && !!s.ledger.current?.sees(r.line); if (on !== s.ui.get().runSeen) s.ui.set({ runSeen: on }); const a = core.ask(), asked = !!a && a.docId === id && !!s.ledger.current?.sees(a.line); if (asked !== s.ui.get().askSeen) s.ui.set({ askSeen: asked }); reportHere(); };
  useEffect(() => { seen(); addEventListener("scroll", seen, { passive: true }); addEventListener("resize", seen); let frame = 0; const off = core.subscribe(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(seen); }); return () => { cancelAnimationFrame(frame); /* or it would answer for the page you just left */ removeEventListener("scroll", seen); removeEventListener("resize", seen); off(); s.ui.set({ runSeen: false, askSeen: false }); }; });
  if (!doc) return null;

  const hits = find?.q.trim() ? core.find(find.q, id) : [], i = Math.min(find?.i ?? 0, Math.max(0, hits.length - 1)), z = core.zoomTitle(doc), empty = !doc.text.trim();
  const ended = mine && (mine.phase === "done" || (mine.phase === "ready" && mine.line < 0 && !mine.isBreak)) ? mine : null;
  return (
    <article className="mx-auto w-full max-w-(--page-w,940px) px-[clamp(16px,4vw,48px)] pt-3 phone:px-4.5 phone:pt-2" aria-label={pageName(doc)}>
      {z ? <ZoomHead doc={doc} z={z} /> : <Head doc={doc} phone={phone} peers={peers} />}
      {find && <FindBar q={find.q} i={i} n={hits.length} current={hits[i]?.line} docId={id} />}
      {tag && <div data-t={tag} className="mb-3 flex items-center gap-3 rounded-lg bg-tag/7 py-1.5 pr-1.5 pl-3.5 text-[13px] ring-1 ring-inset ring-tag/18"><span className="font-semibold text-tag">#{tag}</span><span className="flex-1 text-muted">picked out on this page</span><Button look="quiet" onClick={() => s.openTag(tag)}>Every page</Button><Button look="quiet" onClick={() => s.openPage(id, { at: at ?? null, keep: true })}>Clear</Button></div>}
      <Ledger ref={(h) => { s.ledger.current = h; }} core={core} doc={doc} touch={touch} tag={tag} peers={peers} mentions={mentions} search={find?.q.trim() ? { q: find.q, current: hits[i]?.line ?? -1 } : null}
        focusMode={core.state.settings.focusMode && !!mine && mine.phase !== "done" && mine.line >= 0} onView={seen} onResult={s.told} dates={s.dates.ledger} onDown={() => !!s.dates.ui?.focusArrivals()}
        onOpenTag={(t) => s.openPage(id, { at: at ?? null, tag: t })} onZoom={(key) => s.openPage(id, { at: key })} onLineMenu={(line, rect) => s.ui.set({ side: { at: rect, rows: [], line: { docId: id, line, text: s.core.doc(id)?.text } } })} onPlanFor={(line, rect) => s.ui.set({ planFor: { docId: id, line, at: rect, text: s.core.doc(id)?.text ?? "" } })}
        onOpenLink={(link) => openLink(link)} onGoTo={(docId, line) => s.openPage(docId, { line, glow: true })} onUp={z ? () => { const h = document.querySelector<HTMLTextAreaElement>("[data-line-name]"); h?.focus(); h?.setSelectionRange(h.value.length, h.value.length); } : undefined} />
      <CameDue on={!z && !tag && !find && core.todayPlan()?.id === id} />
      <HiddenDone doc={doc} />
      {ended && <section aria-label="How it went" className="mt-5 flex animate-rise flex-col items-start gap-1 rounded-xl bg-tint/3 px-5 py-4.5 ring-1 ring-inset ring-line">
        <h2 className="text-[19px] font-semibold tracking-[-.02em] text-balance phone:text-[21px]">{ended.title}</h2>
        {ended.summary && <p className="max-w-[60ch] text-pretty text-muted nums">{ended.summary}</p>}
        <Actions r={ended} className="mt-2.5" />
      </section>}
      <Backlinks doc={doc} />
      {size !== "desktop" && <TryList card />}
      {(core.state.settings.guide || empty) && <Guide kind={doc.kind} closable={!empty} />}
      <div className="h-[calc(var(--bar-bottom)+30vh)]" onPointerDown={(e) => { if (e.pointerType === "mouse") { e.preventDefault(); s.ledger.current?.focus("end"); } }} />
    </article>
  );
  function openLink(link: string) {
    const to = core.resolve(link, doc!);
    if (!to) return s.newPage(doc!.kind, link.split("›")[0]!.trim().slice(0, 60));
    if ("url" in to) { if (/^https?:\/\//i.test(to.url)) open(to.url, "_blank", "noopener,noreferrer"); return; }
    const d = core.doc(to.docId), l = d && to.line != null ? core.lines(d)[to.line] : null;
    s.openPage(to.docId, { at: l?.key ?? null });
  }
}

function Head({ doc, phone, peers }: { doc: Doc; phone: boolean; peers: PeerPresence[] }) {
  useStatus(); // a link was made or ended
  const s = useShell(), p = s.core.summary(doc), run = s.core.run(), here = run?.docId === doc.id && run.phase !== "done";
  const shared = s.platform.live.shared(doc.id);
  const myName = String(s.core.state.settings.displayName ?? "").trim();
  const [naming, setNaming] = useState(false), [draft, setDraft] = useState("");
  const saveName = () => {
    const next = draft.replace(/[\r\n\t]+/g, " ").trim().slice(0, 40);
    if (next) s.core.dispatch({ do: "set", settings: { displayName: next } });
    setNaming(false); setDraft("");
  };
  return (
    <header className="pb-4">
      <div className="flex flex-wrap items-center gap-1">
        <input data-page-name aria-label="Page name" value={doc.name} maxLength={60} placeholder={doc.kind === "plan" ? "Untitled plan" : "Untitled project"} spellCheck={false} enterKeyHint="done"
          onChange={(e) => s.core.dispatch({ do: "rename", docId: doc.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); s.ledger.current?.focus("end"); } }}
          className="min-w-0 flex-1 truncate rounded-xs bg-transparent py-1 text-[28px] leading-tight font-bold tracking-[-.028em] outline-none placeholder:text-ghost phone:text-[30px]" />
        {peers.length > 0 && (
          <div data-presence-pills className="flex flex-wrap items-center gap-1.5 pr-1" aria-label="People here">
            {peers.map((peer) => (
              <span key={peer.clientId} data-presence-pill={peer.name || "Guest"}
                className="inline-flex max-w-32 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium text-ink"
                style={{ background: `color-mix(in srgb, ${peer.color} 14%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${peer.color} 34%, transparent)` }}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: peer.color }} aria-hidden />
                <span className="truncate">{peer.name || "Guest"}</span>
              </span>
            ))}
          </div>
        )}
        {shared && !myName && (naming ? (
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); saveName(); }}>
            <input aria-label="Your name" value={draft} maxLength={40} placeholder="Your name" autoFocus
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setNaming(false); setDraft(""); } }}
              className="h-7 w-32 rounded-full bg-tint/6 px-3 text-[13px] text-ink outline-none ring-1 ring-inset ring-line focus:ring-ink-2" />
            <Button type="submit" look="soft" size="pill" disabled={!draft.trim()}>Save</Button>
          </form>
        ) : (
          <Button look="quiet" size="pill" onClick={() => setNaming(true)}>Add your name</Button>
        ))}
        {phone ? <IconButton label="This page" onClick={() => s.ui.set({ sheet: "page" })} className="-mr-2.5"><Ellipsis size={22} /></IconButton> : <Soon of={PageMenus} ids={["share", "more"]} doc={doc} now={() => <><IconButton label="Share this page" onClick={() => s.ui.set({ menu: "share" })}><Share size={17} strokeWidth={1.8} /></IconButton><IconButton label="More for this page" onClick={() => s.ui.set({ menu: "more" })}><Ellipsis size={18} /></IconButton></>} />}
      </div>
      <p className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted nums phone:text-[15px]">
        {p.headline ? <span><b className="font-semibold text-ink-2">{p.headline}</b>{p.doneBy && ` · done by ${p.doneBy}${p.running || phone ? "" : " if you start now"}`}</span> : <span>{p.done ? "All done" : doc.kind === "plan" ? "A plan. Numbers are minutes" : "A project. Numbers are pomodoros"}</span>}
        {!phone && p.canStart && !here && <Button look="soft" size="pill" title="Starts from the line the caret is on" onPointerDown={(e) => e.preventDefault()} onClick={s.start}><Play size={10} fill="currentColor" strokeWidth={0} />{p.startLabel}<Kbd className="ml-0.5 bg-tint/8 px-1 py-0.5 text-[10px] text-current ring-0">{keyFor("start")}</Kbd></Button>}
        <DueChip doc={doc} /><FreshDay doc={doc} />
      </p>
    </header>
  );
}
function ZoomHead({ doc, z }: { doc: Doc; z: { title: string; summary: string; crumbs: { title: string; key: string | null }[] } }) {
  const s = useShell(), phone = useSize() === "phone";
  return (
    <header className="pb-4">
      <div className="flex items-center gap-1">
      <nav aria-label="Where this line sits" className="-ml-2 flex min-w-0 flex-1 items-center overflow-hidden text-[13px] text-muted phone:text-[15px]">
        <IconButton small label="Up one level" onClick={() => s.openPage(doc.id, { at: z.crumbs.at(-1)?.key ?? null })}><ArrowLeft size={16} /></IconButton>
        {z.crumbs.map((c, i) => <span key={i} className="flex min-w-0 items-center">{!!i && <span className="px-1 text-ghost">›</span>}<button type="button" onClick={() => s.openPage(doc.id, { at: c.key })} className="truncate rounded-xs px-1 py-1 hover:text-ink touch:py-3">{c.title || pageName(doc)}</button></span>)}
      </nav>
      {phone ? <IconButton label="This page" onClick={() => s.ui.set({ sheet: "page" })} className="-mr-2.5"><Ellipsis size={22} /></IconButton> : <Soon of={ShareMenu} ids={["share"]} doc={doc} now={() => <IconButton label="Share this line" onClick={() => s.ui.set({ menu: "share" })}><Share size={17} strokeWidth={1.8} /></IconButton>} />}
      </div>
      <div className="flex items-baseline justify-between gap-x-4 phone:flex-col phone:items-stretch"><LineName doc={doc} title={z.title} /><span className="shrink-0 text-[13px] text-muted nums phone:text-[15px]">{z.summary}</span></div>
      <LineDates doc={doc} />
      {!phone && s.core.summary(doc).canStart && !s.core.summary(doc).running && <Button look="soft" size="pill" className="mt-1" onPointerDown={(e) => e.preventDefault()} onClick={s.start}><Play size={10} fill="currentColor" strokeWidth={0} />Start this part</Button>}
    </header>
  );
}

/** The zoomed line, as the heading of its own page. Writing in it writes the line; an empty name isn't written, or the line would be gone. */
function LineName({ doc, title }: { doc: Doc; title: string }) {
  const s = useShell(), { core } = s, [draft, setDraft] = useState<string | null>(null);
  const line = core.lines(doc).findIndex((l) => l.type !== "blank" && l.key === doc.zoom), raws = doc.text.split("\n"), raw = raws[line] ?? "", dated = core.lines(doc)[line]?.dates, [words, dates] = dated ? cutDates(raw) : [raw, ""], text = words.trim();
  // Your own spacing holds while you type, until the line says something else (an edit from another device).
  const typed = draft == null ? null : tidy(draft), value = draft != null && (!typed || typed === tidy(text)) ? draft : text;
  function write(to: string) {
    setDraft(to); const t = tidy(to); if (!t || line < 0 || t === text) return;
    // Its dates stay at the end of the line, out of the heading.
    const [name, more] = dated ? cutDates(t) : [t, ""];
    raws[line] = raw.slice(0, raw.length - raw.trimStart().length) + name + (dated ? writeDates({ ...readDates(dates), ...readDates(more) }) : ""); core.dispatch({ do: "text", docId: doc.id, text: raws.join("\n") });
    // Stay on this line, even when its new name is also another line's.
    const d = core.doc(doc.id), key = d && core.lines(d)[line]?.key; if (key && d.zoom !== key) core.dispatch({ do: "zoom", docId: doc.id, key });
  }
  function down() {
    const v = core.view(doc), l = core.lines(doc)[line]; let to = line + 1; while (l && to <= l.end && v.hidden[to]) to++;
    if (l && to <= l.end) s.ledger.current?.focusLine(to, { col: raws[to]!.length - raws[to]!.trimStart().length }); else s.ledger.current?.focus("end");
  }
  return (
    <h1 aria-label={title} className="grid min-w-0 flex-1 text-[25px] leading-tight font-bold tracking-[-.025em] *:[grid-area:1/1] touch:*:py-1.5">
      <span aria-hidden="true" className="invisible break-words whitespace-pre-wrap">{value || " "}</span>
      <textarea data-line-name aria-label="Line" rows={1} value={value} spellCheck={false} enterKeyHint="done" onChange={(e) => write(e.target.value.replace(/\s*\n\s*/g, " "))} onBlur={() => setDraft(null)}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return; if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); if (line >= 0) s.ledger.current?.subline?.(line); return; } if (e.shiftKey) return; if (e.key === "Enter" || e.key === "Escape" || (e.key === "ArrowDown" && e.currentTarget.selectionEnd === value.length)) { e.preventDefault(); down(); } }}
        className="w-full resize-none overflow-hidden bg-transparent break-words outline-none" />
    </h1>
  );
}
const tidy = (t: string) => t.replace(/\s+/g, " ").trim();

function FindBar({ q, i, n, current, docId }: { q: string; i: number; n: number; current?: number; docId: string }) {
  const s = useShell(), all = q.trim() ? s.core.find(q).length : 0, input = useRef<HTMLInputElement>(null), step = (d: 1 | -1) => { if (n) s.ui.set({ find: { q, i: (i + d + n) % n } }); };
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, []);
  useEffect(() => { if (current != null) s.ledger.current?.reveal(current); }, [s, current, docId]);
  const hold = (e: React.PointerEvent) => e.preventDefault();
  return (
    <search data-find className="sticky top-[calc(var(--bar-top)+4px)] z-15 -mx-1 mb-3 flex h-11 animate-rise items-center gap-1 rounded-lg bg-surface pr-1.5 pl-3.5 shadow-bar ring-1 ring-line-hi focus-within:ring-focus-b/45 phone:h-13">
      <Search size={16} className="shrink-0 text-faint" aria-hidden="true" />
      <input ref={input} value={q} onChange={(e) => s.ui.set({ find: { q: e.target.value, i: 0 } })} placeholder="Find on this page" aria-label="Find on this page" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search"
        onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); step(e.shiftKey ? -1 : 1); } else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); } }}
        className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-[15px] outline-none" />
      <span aria-live="polite" className="shrink-0 text-[12.5px] text-muted nums">{!q.trim() ? "" : n ? `${i + 1} of ${n}` : "Not here"}</span>
      <IconButton small label="Previous match" keys={keyFor("prev")} disabled={!n} onPointerDown={hold} onClick={() => step(-1)} className="phone:hidden"><ChevronUp size={16} /></IconButton>
      <IconButton small label="Next match" keys={keyFor("next")} disabled={!n} onPointerDown={hold} onClick={() => step(1)}><ChevronDown size={16} /></IconButton>
      <button type="button" onClick={() => s.openSearch(q)} title={`Search every page  ${keyFor("findAll")}`} className={cn("h-7 shrink-0 rounded-sm px-2.5 text-[12.5px] font-medium text-muted hover:bg-panel-hi hover:text-ink touch:h-11", !n && all && "bg-link/12 text-link")}>Every page{all ? ` ${all}` : ""}</button>
      <IconButton small label="Close, and go to the match" keys="Esc" onClick={() => s.closeFind(true)}><X size={16} /></IconButton>
    </search>
  );
}
function HiddenDone({ doc }: { doc: Doc }) {
  const s = useShell(), L = s.core.lines(doc); if (!s.core.state.settings.hideDone) return null;
  const n = s.core.view(doc).hidden.filter((h, i) => h && L[i]?.done && L[i]?.own).length;
  return n ? <p className="mt-2 flex items-center gap-1 text-[13px] text-muted phone:text-[15px]">{n} done, hidden<Button look="quiet" size="pill" onClick={() => s.run({ do: "hideDone", on: false })}>Show</Button></p> : null;
}
function Backlinks({ doc }: { doc: Doc }) {
  const s = useShell(), from = s.core.backlinks(doc); if (!from.length) return null;
  return (
    <section aria-labelledby="linked" className="mt-6 border-t border-line pt-4"><h2 id="linked" className="label mb-1.5">Linked from {from.length} place{from.length === 1 ? "" : "s"}</h2>
      {from.map((b) => { const d = s.core.doc(b.docId); return d && <div key={`${b.docId}:${b.line}`} className="pt-1"><p className="text-[12px] text-muted">{pageName(d)}</p><LineButton doc={d} line={b.line} onPick={() => s.openPage(d.id, { line: b.line, glow: true })} /></div>; })}
    </section>
  );
}
