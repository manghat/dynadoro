// Where the shell meets its neighbours. The shell draws everything around the page; the page itself comes from
// src/editor and what's underneath (storage, sync, sound, notifications) from src/platform. Both are handed in once, by
// main.tsx, so the shell never imports from either and stand-ins can take their place.
import type { ComponentType, Ref } from "react";
import type { Command, CommandResult, Core, Cue, Doc, LineKey, Settings } from "@dynadoro/core";

// ─── The editor ───
/** A caret or selection to come back to. The shell keeps it and hands it back; only the editor reads it. */
export type CaretMark = unknown;

/** The editor's side of a date being typed in a line: where it is, and what to do with the words. */
export interface InlineDate {
  rect(): DOMRect | null; type(q: string): void;
  /** Takes the words off and writes these dates on the line (null takes one off). */
  set(dates: Record<string, string | null>): void;
  /** Esc: leave the words, and don't ask about them again. */
  off(): void;
}
/** The picker and Lay it out (shell/dates.ts). Ids are the dates engine's. */
export interface LedgerDates {
  typing(id: string, q: string, side: InlineDate): void; stop(): void;
  open(ids: string[], at: { anchor: DOMRect; q?: string }): void;
  lay(docId: string, line?: number): void;
}

/** What a bullet's menu does with its line. */
export type LineOp = "start" | "check" | "open" | "fold" | "subline" | "duplicate" | "delete";
/** What to say about it. `undo` is the page's own, and false when the page has changed since. */
export interface LineDone { note: string; undo?(): boolean }
export interface LedgerHandle {
  /** Focus with the caret where it was, or at the end of the page. */
  focus(where?: "last" | "end"): void;
  /** Caret on a page line (its end, or after column `col`), scrolled into view. `glow` lights the line once. */
  focusLine(line: number, opts?: { col?: number; glow?: boolean }): void;
  /** Scroll a line into view without touching the caret. */
  reveal(line: number, opts?: { glow?: boolean }): void;
  /** The line the person put the caret on, or null when they didn't ("Starting where you are", docs/PRODUCT.md). */
  caretLine(): number | null;
  /** The active caret line (focused or placed), or -1 if none. */
  activeLine?(): number;
  /** The selected text when it's within one line, for carrying into a search. */
  selectedText(): string;
  mark(): CaretMark | null;
  restore(mark: CaretMark): void;
  /** Is this page line on screen, not hidden and not behind the bars? Decides whether the run chip shows. */
  sees(line: number): boolean;
  hasFocus(): boolean;
  /** Bring the line the timer is asking about into view and focus its answers. False when it isn't on this page. */
  focusAsk?(): boolean;
  /** Caret in a line's subline (docs/PRODUCT.md "Sublines"), which is made if it has none. */
  subline?(line: number): void;
  /** From the menu on a line's bullet: what's under the line goes with it. */
  lineOp?(line: number, what: LineOp): LineDone | void;
  /** Draw the answers again: the days on offer changed. */
  again?(): void;
}
export interface PeerPresence {
  clientId: string;
  personId: string;
  name: string;
  color: string;
  line: number;
  words: string;
}
export interface MentionPerson {
  personId: string;
  name: string;
  handle: string;
  color: string;
}

export interface LedgerProps {
  ref?: Ref<LedgerHandle>;
  core: Core;
  doc: Doc;
  /** Lines that don't match are hidden, matches are lit; `current` is the solid one. */
  search?: { q: string; current: number } | null;
  /** Only lines with this tag, what they sit under and what's under them stay lit. */
  tag?: string | null;
  /** Dim everything but the running step. Already includes "is there a run on this page". */
  focusMode?: boolean;
  /** A thumb-sized page: key row, swipes, long answers on their own line. */
  touch?: boolean;
  /** The person asked for something the shell owns. */
  onOpenLink(link: string): void;
  /** An answer that names a line somewhere ("today 9:00"): the line itself, so two with one name can't be mixed up. */
  onGoTo?(docId: string, line: number): void;
  onOpenTag(tag: string): void;
  onZoom(key: LineKey | null): void;
  onPlanFor(line: number, at: DOMRect): void;
  /** Right-click on a line's bullet. */
  onLineMenu?(line: number, at: DOMRect): void;
  /** Up from the first row. Only given when there's a heading above to go to (the zoomed line's). */
  onUp?(): void;
  /** Down from the last row. True when there was something under the page to go to. */
  onDown?(): boolean;
  /** Without it, dates are shown but there is no picker. */
  dates?: LedgerDates;
  /** A command the editor ran itself: the shell says its note, asks again when it needs confirming. */
  onResult?(result: CommandResult, cmd: Command): void;
  /** What's in view or under the caret changed (scroll, typing): cheap, called at most once a frame. */
  onView?(): void;
  /** Active remote collaborators on this page (Step 3 presence). */
  peers?: PeerPresence[];
  /** Named collaborators on this page for `@` autocomplete (Step 4 mentions). */
  mentions?: MentionPerson[];
}

// ─── The platform ───
export interface Say {
  /** A passing note at the foot of the window, with at most one button. One that says "this page" names it in `page`:
   *  it's only there while that page is, and waits for it if it's still opening. `away` is said instead, wherever you
   *  are, if you've left. */
  (text: string, action?: { label: string; run(): void }, ms?: number, page?: string, away?: string): void;
}
/** What the platform can ask of the shell. Given to it once, when the shell mounts. */
export interface ShellHost {
  say: Say;
  /** The line that wants you (a notification was tapped): the one being asked about, or the running one. */
  goToRun(): void;
  openPage(docId: string): void;
  openSettings(section?: SettingsSection): void;
  /** The core's `celebrate` and `cue` go to the host the platform builds; it passes them on here. */
  celebrate(what: { kind: "step" | "branch" | "project" | "plan"; docId: string; key?: LineKey; title?: string; nth?: number }): void;
  cue(cue: Cue): void;
  /** Native Mac menu/hotkey commands routed to the shell. */
  macCommand?(name: string): void;
}
export type SettingsSection = "timer" | "sound" | "look" | "writing" | "days" | "pages" | "sync" | "device";

/** The one quiet offer to make now. The platform decides which and when (platform/offer.ts); the shell only waits until nothing is open over it. */
export interface Offer { id: "install" | "notify" | "sync" | "update"; text: string; label: string; run(): void; dismiss(): void }

export interface PlatformStatus {
  /** Where writing is kept: safely, only until the tab closes (private mode), or not at all (the disk is full). */
  storage: "ok" | "memory" | "full";
  online: boolean;
  sync: { state: "off" | "ok" | "busy" | "offline" | "locked" | "error"; email?: string; at?: number; error?: string };
  offer: Offer | null;
  /** One entry for each link there is, so whoever shows them hears of a new one. */
  shared: string[];
  /** Live links can be made. Here as well as in `live`, so a menu that's already open hears of it. */
  canShare: boolean;
}
export interface SharedPage { kind: Doc["kind"]; name: string; text: string }
export interface Platform {
  core: Core;
  status(): PlatformStatus;
  subscribe(fn: () => void): () => void;
  attach(host: ShellHost): () => void;

  /** Called once the first page is on screen. */
  drawn?(): void;
  /** A mini timer of the platform's own (the Mac app makes its window small and keeps it on top). */
  mini?: { on(): boolean; subscribe(fn: () => void): () => void; toggle(): void };

  preview(what: { sound: Settings["sound"] } | { ambience: Settings["ambience"] }): void;
  /** Every page as Markdown files; one page; and files in. `importFiles` answers the pages it made. */
  exportPages(docId?: string): Promise<void>;
  importFiles(files: File[]): Promise<{ docIds: string[] }>;
  /** Share → "Send a copy" and "Edit together". They do the clipboard and say what happened. */
  sendCopy(docId: string, line?: number | null): Promise<void>;
  live: {
    available: boolean;
    /** Editable links, to the page or to one line (`line`) and what's under it. */
    shared(docId: string, line?: number | null): boolean; share(docId: string, line?: number | null): Promise<void>; stop(docId: string, line?: number | null, link?: string | null): Promise<void>;
    /** A line edited together that waits for its owner to look at it, and going on. */
    paused(docId: string, line: number | null): { why: "old" | "page"; here: boolean } | null; resume(docId: string, line: number): Promise<void>;
    /** View-only links, to the page (`line` null) or to one line and what's under it. `lines`: the page's lines with a link of either kind. */
    viewed(docId: string, line: number | null): boolean; lines(docId: string): number[];
    shareView(docId: string, line: number | null): Promise<void>; stopView(docId: string, line: number | null, link?: string | null): Promise<void>;
  };
  /** What a view-only link shows now; no page when nothing has changed since `version`. Throws `{ status: 404 }` once it has ended. */
  look(code: string, version: number): Promise<{ version: number; page: SharedPage | null }>;
  /** Live presence on whole-page shared links (hosted server with `presence: true`). */
  presence?: {
    peers(docId: string): PeerPresence[];
    subscribe(fn: () => void): () => void;
    setLine(docId: string, line: number, words: string): void;
    setAway(docId: string): void;
  };
  /** `@mentions` on shared pages: roster handles for autocomplete + unread mention badges. */
  mentions?: {
    people(docId: string): MentionPerson[];
    unread(): ReadonlySet<string>;
    subscribe(fn: () => void): () => void;
    clear(docId: string): void;
    setViewing(docId: string | null): void;
  };
  watchView?(code: string, handlers: {
    onUpdate(got: { version: number; page: SharedPage }): void;
    onVersion(version: number): void;
    onEnded(): void;
    onState?(wsConnected: boolean): void;
  }): () => void;
  /** `#p=…` and `#auth=…` in the address, already taken out of it. Answers the page to show, if there is one. */
  openLink(kind: "p" | "auth", code: string): Promise<{ docId?: string; settings?: SettingsSection; view?: string }>;

  /** Settings → Sync, This device, and (on Mac) Pages folder rows for a shell `Group` (packages/ui "settings"). */
  SyncSettings: ComponentType;
  DeviceSettings: ComponentType;
  PagesSettings?: ComponentType;
}
