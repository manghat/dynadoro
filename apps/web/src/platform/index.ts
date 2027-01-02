// Everything under the app: `createPlatform()` finds or moves in the pages, makes the core and keeps it saved, synced,
// on time and heard. The shell gets it through src/shell/ports.ts and never sees the parts.
import { createCore, migrate, type Core } from "@dynadoro/core";
import { createKeeper, finishLeft } from "@/state/keeper";
import { live, type LiveValue } from "@/state/live";
import { moveIn, unpack } from "@/state/movein";
import { pack } from "@/state/pack";
import { memoryStore, openStore, type Store, type Stored } from "@/state/store";
import { createTabs } from "@/state/tabs";
import type { Offer, Platform, PlatformStatus, SettingsSection, ShellHost } from "@/shell/ports";
import { createClock, type Clock } from "./clock";
import { createDevice, type Device } from "./device";
import { exportPages, importFiles } from "./files";
import { firstVisit, isSample } from "./first";
import { tried, watchTried } from "@/state/tried";
import { cleanText, copyText, packPage, SHARE_AT, unpackPage } from "./links";
import { createMentions } from "./mentions";
import { pickOffer } from "./offer";
import { latePusher, type LatePusher } from "./push-late";
import { createSound, type Sound } from "./sound";
import { lateSync, syncCode, used as usesSync, type LateSync } from "./sync-late";
import { soon } from "./ui/soon";
import { createUpdates, type Updates } from "./update";
import { watchView } from "./view-watch";

/** The parts, for the platform's own components. */
export interface Inside {
  core: Core; sync: LateSync; device: Device; updates: Updates; push: LatePusher;
  /** A sign-in that came back to the wrong place: its one-time code, to carry over by hand. */
  stray: LiveValue<string | null>;
  say(text: string, action?: { label: string; run(): void }, ms?: number): void;
  signIn(): Promise<void>; finishSignIn(code: string): Promise<boolean>;
  /** Open an external URL (native Mac opens default browser instead of navigating the WKWebView). */
  openURL?(url: string): void;
}
/** `window.DynadoroTest`, only with ?test in the address. */
export interface TestHook {
  /** `core.replace(change, "sync")` is a change from another device. */
  core: Core;
  /** Everything so far is on disk, so a reload brings it back. */
  flush(): Promise<void>;
  /** Show this state (a full disk, sync locked, an offer) until the next call; {} goes back to the truth. */
  status(p: Partial<PlatformStatus>): void;
}
const EMPTY_PEERS: import("@/shell/ports").PeerPresence[] = [];
type Said = Parameters<ShellHost["say"]>;
const DAY = 864e5;

export async function createPlatform(): Promise<Platform & { inside: Inside; stop(): void }> {
  // Native macOS WKWebView host: lazy-load Mac adapter so web initial bundle pays 0 KB.
  if (typeof window !== "undefined" && (window as { webkit?: { messageHandlers?: { tempo?: unknown } } }).webkit?.messageHandlers?.tempo) {
    const { createMacPlatform } = await import("./mac");
    return createMacPlatform();
  }
  // ─── The shell, once it's there; until then what's said waits ───
  let shell: ShellHost | null = null, waiting: ((s: ShellHost) => void)[] = [];
  const tell = (fn: (s: ShellHost) => void) => { if (shell) fn(shell); else waiting.push(fn); };
  const say = (...a: Said) => tell((s) => s.say(...a));

  // ─── Pages ───
  let store: Store, memory = false, stored: Stored | null = null, tabId = "";
  const old = (() => { try { return window.localStorage; } catch { return null; } })();
  const fromOld = async () => { const a = await moveIn(store, old, migrate, tabId); stored = a.stored; };
  const parted: { onLead(): Promise<void>; onLed(): void; onFollow(): void; onSaved(rev: number): void } = { onLead: async () => {}, onLed() {}, onFollow() {}, onSaved() {} };
  // The tab's own name has to exist before the first write.
  tabId = Math.random().toString(36).slice(2, 12);
  try {
    store = await openStore();
    await fromOld();
    if (stored) stored = await finishLeft(store, stored, old, tabId);
    else {
      // A first visit. Written before anything else, so two tabs opened together share one first page.
      const first = pack(firstVisit(), 0);
      await store.claim(tabId);
      const made = await store.write({ rev: 0, tab: tabId, base: null, pack: first, sync: { state: null } });
      stored = await store.read();
      if (made.ok && stored) tried.begin();
    }
  } catch (e) {
    console.warn("Dynadoro can't use this browser's storage:", e);
    // Pages may be in a database that won't open today. Show what the old app left if there is any, and say where we are.
    store = memoryStore(); memory = true; stored = null;
    await fromOld().catch(() => {});
  }

  // For someone who uses sync it's here from the start. If it can't be fetched, the pages open anyway and it's tried again.
  const engine = usesSync(stored && (stored as Stored).sync.state) ? await syncCode().catch(() => null) : null;

  // ─── The core ───
  let lastActive = Date.now(), clock: Clock | null = null, sound: Sound | null = null;
  const core = createCore(stored ? unpack((stored as Stored).pack) : firstVisit(), {
    now: Date.now, lastActive: () => lastActive,
    cue: (cue, manual) => clock?.cue(cue, manual),
    celebrate: (what) => tell((s) => s.celebrate(what)),
  });
  const off = new AbortController(), on = (t: string, f: (e: Event) => void, target: EventTarget = window) => target.addEventListener(t, f, { capture: true, signal: off.signal });
  for (const t of ["pointerdown", "keydown", "wheel"]) on(t, () => { lastActive = Date.now(); });

  const tabs = createTabs({ claim: (...a) => store.claim(...a), onLead: () => parted.onLead(), onLed: () => parted.onLed(), onFollow: () => parted.onFollow(), onSaved: (r) => parted.onSaved(r) }, tabId);
  const keeper = createKeeper({
    core, store, memory, stored, tab: tabId, notes: old, saved: (rev) => tabs.saved(rev),
    lostLead: () => { tabs.stepDown(); if (!document.hidden) void tabs.lead(); },
  });
  on("pagehide", () => keeper.leaving());
  on("pageshow", (e) => { if ((e as PageTransitionEvent).persisted) { keeper.back(); void keeper.refresh().catch(() => {}); } });
  on("visibilitychange", () => { if (document.hidden) keeper.leaving(); else if (!tabs.leading()) void keeper.refresh().catch(() => {}); }, document);

  // ─── What it does ───
  let viewingDocId: string | null = null;
  let mentionsRef: ReturnType<typeof createMentions> | null = null;
  const sync = lateSync({
    core, keeper, tabs, store, isSample, say: (t, ms) => say(t, undefined, ms),
    onSyncedText: (docId, oldText, newText) => mentionsRef?.onSyncedText(docId, oldText, newText),
    onRosterChange: () => mentionsRef?.refresh(),
  }, engine);
  const unwatch = watchTried(core), spent = () => { if (sync.view.get().locked) tried.never(); }; // locked: the account is from another device
  sync.view.subscribe(spent); spent();
  const device = createDevice({ core, store });
  const mentions = createMentions({
    getDocs: () => core.state.docs,
    getActiveDocId: () => viewingDocId,
    isHidden: () => document.hidden,
    isShared: (docId) => !!sync.client.linked(docId),
    getRoomId: (docId) => sync.client.linked(docId)?.r ?? null,
    getPeople: (docId) => sync.client.people(docId),
    getMyPersonId: (docId) => sync.client.personId(docId),
    getMyName: () => String(core.state.settings.displayName ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40),
    notify: (title, body, opts) => device.notify(title, body, opts),
  });
  mentionsRef = mentions;
  on("visibilitychange", () => { if (!document.hidden && viewingDocId) mentions.clear(viewingDocId); }, document);
  const updates = createUpdates({ timing: () => core.state.run?.phase === "running", flush: () => keeper.flush() });
  sound = createSound(core);
  clock = createClock({
    core: () => core, sound: () => sound!, leading: () => tabs.leading(), quiet: () => sync.quiet(),
    say: (t, ms) => say(t, undefined, ms), notify: (t, b) => device.notify(t, b), passCue: (cue) => tell((s) => s.cue(cue)), refresh: () => keeper.refresh(),
  });
  const push = latePusher({
    core, store, leading: () => tabs.leading(), quiet: () => sync.quiet(), server: () => sync.client.server(), syncedAt: () => sync.view.get().at,
    account: () => { const a = sync.client.account(); return a?.key ? { server: a.server, key: a.key } : null; },
    allowed: () => !memory && device.view.get().notify === "on", tick: () => clock?.check(), audible: () => sound!.audible(),
  });
  keeper.onRun(() => push.touched()); // after sync's own, which makes this the device that rings
  sync.view.subscribe(push.check); device.view.subscribe(push.check);
  parted.onLead = async () => { await keeper.refresh(true); sync.reload(); };
  parted.onLed = () => { clock?.check(); void sync.round(); push.check(); };
  parted.onSaved = () => {
    // Someone else wrote. The leader's own sync state is newer than anything stored; a follower reads it all.
    const mine = tabs.leading();
    if (!mine && document.hidden) return; // it reads everything when it's next looked at
    void keeper.refresh(!mine).then(() => { if (!mine) sync.reload(); }).catch(() => {});
  };

  // ─── Links and shared text ───
  const used = new Set<string>(), stray = live<string | null>(null);
  const open = (docId: string) => tell((s) => s.openPage(docId));
  const mac = () => /Mac/.test(navigator.platform || "") && !navigator.maxTouchPoints;
  const inMac = (code: string) => (mac() ? { label: "Open in the Mac app", run: () => { location.href = `dynadoro://open?p=${code}`; } } : undefined);
  async function openShared(code: string): Promise<string | undefined> {
    if (code[0] === "L") {
      let id: string;
      try { id = await sync.act((c) => c.join(code)); }
      catch (e) { say((e as { status?: number }).status === 404 ? "That live link has ended." : "That live link doesn’t open.", undefined, 7000); return; }
      say("This page is shared. Changes go both ways.", inMac(code), 12_000, id);
      return id;
    }
    let p; try { p = await unpackPage(code); } catch { say("That link doesn’t open. It may have been cut short.", undefined, 7000); return; }
    // The same page twice is still one page.
    const same = core.state.docs.find((d) => d.kind === p.kind && d.name === p.name && d.text === p.text);
    const id = same?.id ?? core.dispatch({ do: "newDoc", kind: p.kind, name: p.name, text: p.text }).docId;
    say(`${p.name ? `“${p.name}”` : "The page"} is in your pages now. It’s your own copy.`, inMac(code), 12_000);
    return id;
  }
  async function finishSignIn(code: string): Promise<boolean> {
    try { await sync.act((c) => c.redeem(code)); stray.set(null); return true; }
    catch (e) {
      // Google's answer opened in the browser while the sign-in was started in the installed app (or the other way).
      if (!sync.view.get().waiting) stray.set(code);
      else say(`Sign-in didn’t finish (${(e as Error).message}). Try it again from Settings.`, undefined, 12_000);
      return false;
    }
  }
  async function openLink(kind: "p" | "auth", code: string): Promise<{ docId?: string; settings?: SettingsSection; view?: string }> {
    if (kind === "p" && code[0] === "V") return { view: code }; // someone else's page, only to look at
    if (used.has(code)) return {};
    used.add(code);
    if (kind === "auth") { await finishSignIn(code); return { settings: "sync" }; }
    const docId = await openShared(code).finally(() => used.delete(code)); // opening a link again later is fine
    return docId ? { docId } : {};
  }
  async function takeShared() {
    if (!("caches" in window)) return;
    const box = await caches.open("dynadoro-inbox"), at = `${import.meta.env.BASE_URL}inbox`, got = await box.match(at); if (!got) return;
    const [title = "", text = "", url = ""] = ((await got.json()) as string[]).map((x) => cleanText(String(x)));
    await box.delete(at);
    const body = [text, text.includes(url) ? "" : url].filter(Boolean).join("\n").slice(0, 200_000); if (!body && !title) return;
    const made = core.dispatch({ do: "newDoc", kind: "plan", name: title.replace(/\n/g, " ").slice(0, 60) || "Shared", text: body || title });
    if (made.docId) open(made.docId);
  }
  function route() {
    const q = new URLSearchParams(location.search), shared = q.has("shared"), run = q.has("run"), room = q.get("room"); if (!shared && !run && !room) return;
    q.delete("shared"); q.delete("run"); q.delete("room"); // off the address first: a reload doesn't do it again
    history.replaceState(history.state, "", location.pathname + (q.size ? `?${q}` : "") + location.hash);
    if (shared) void takeShared().catch(() => {});
    if (run) setTimeout(toRun); // a notification was tapped with the app closed. Once main.tsx has made the router: it can't go anywhere before that
    if (room) setTimeout(() => {
      const id = core.state.docs.find((x) => sync.client.linked(x.id)?.r === room)?.id;
      if (id) open(id);
    });
  }
  const toRun = () => tell((s) => s.goToRun());
  on("dynadoro:run", toRun);
  on("dynadoro:open-page", (e) => { const docId = (e as CustomEvent<string>).detail; if (docId) open(docId); });
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data === "go-to-run") toRun();
    else if (e.data && typeof e.data === "object" && (e.data as { go?: string }).go === "page") {
      const d = e.data as { docId?: string; roomId?: string };
      const id = d.docId ?? (d.roomId ? core.state.docs.find((x) => sync.client.linked(x.id)?.r === d.roomId)?.id : undefined);
      if (id) open(id);
    }
  }, { signal: off.signal });

  // ─── The one quiet offer worth making now, if any (offer.ts decides) ───
  let later = false; // "Not now" to an update: for this visit. It still goes in by itself once nobody's here.
  function offer(): Offer | null {
    const d = device.view.get(), s = sync.view.get(), run = core.state.run, docs = core.state.docs, settings = (section: SettingsSection) => tell((x) => x.openSettings(section));
    const real = docs.filter((x) => !isSample(x) && x.text.trim()), since = Date.now() - Math.min(Date.now(), ...real.map((x) => x.created ?? Date.now()));
    const id = pickOffer({
      run: !run ? null : run.phase === "running" ? "running" : "waiting", update: updates.ready.get() && !later, asked: d.prefs.asked,
      canNotify: d.notify === "ask" || d.notify === "needs-install", canInstall: d.canInstall && real.length > 0,
      canSync: s.available && !s.account && since > DAY, wrote: docs.some((x) => (x.updated ?? 0) > (x.created ?? 0) + 60_000),
    });
    const make = (text: string, label: string, run: () => void): Offer => ({ id: id!, text, label, run, dismiss: () => { if (id === "update") { later = true; refresh(); } else device.asked(id!); } });
    if (id === "update") return make("A new version is ready.", "Restart", () => updates.apply());
    if (id === "notify") return d.notify === "ask" ? make("Hear when a block ends, even from another tab.", "Turn on", () => { device.asked("notify"); void device.askNotify(); })
      : make("To ring on iPhone, Dynadoro needs to be on your Home Screen.", "Show me how", () => { device.asked("notify"); settings("device"); });
    if (id === "install") return make("Keep Dynadoro as an app, with its own icon.", "Install", () => { device.asked("install"); void device.install(); });
    if (id === "sync") return make("Your pages can follow you to your other devices, encrypted.", "Set up sync", () => { device.asked("sync"); settings("sync"); });
    return null;
  }

  // ─── What the shell sees ───
  const inside: Inside = {
    core, sync, device, updates, push, stray, say, finishSignIn,
    async signIn() {
      const url = await sync.act((c) => c.signInUrl("web"));
      // The secret that finishes it has to be on disk before this page goes away.
      await keeper.flush();
      location.assign(url);
    },
  };
  let pretend: Partial<PlatformStatus> = {}; // tests only
  const compute = (): PlatformStatus => {
    const v = sync.view.get(), h = keeper.health.get();
    const state = !v.account ? (v.links.length && v.error === "offline" ? "offline" : "off") : v.locked ? "locked" : v.error === "offline" ? "offline" : v.error ? "error" : v.busy ? "busy" : "ok";
    return { storage: h === "failing" ? "full" : h, online: navigator.onLine, sync: { state, ...(v.account ? { email: v.account.email } : {}), ...(v.at ? { at: v.at } : {}), ...(v.error ? { error: v.error } : {}) }, offer: offer(), shared: v.links, canShare: v.available, ...pretend };
  };
  // The same object while nothing changed, so React can read it.
  let status = compute(), shown = JSON.stringify(status);
  const changed = live(0), refresh = () => { const next = compute(), s = JSON.stringify(next); if (s !== shown) { status = next; shown = s; changed.set(changed.get() + 1); } };
  for (const l of [sync.view, device.view, updates.ready, keeper.health]) l.subscribe(refresh);
  // With ?test in the address, as in the shipped app: a browser test can read and change pages, and see each trouble.
  if (new URLSearchParams(location.search).has("test")) Object.assign(window, { DynadoroTest: { core, flush: () => keeper.flush(), status(p: Partial<PlatformStatus>) { pretend = p; refresh(); } } satisfies TestHook });
  core.subscribe(() => { refresh(); mentions.refresh(); }); on("online", refresh); on("offline", refresh);

  const syncRows = soon(async () => { const [ui] = await Promise.all([import("./ui/sync-settings"), sync.ready()]); return ui.syncSettings(inside); }), deviceRows = soon(async () => (await import("./ui/device-settings")).deviceSettings(inside));
  setTimeout(() => { syncRows.fetch(); deviceRows.fetch(); }, 1500); // ready by the time someone opens Settings

  await device.start();
  sync.start(); clock.start(); updates.start(); push.start();
  if (!document.hidden) void tabs.lead().catch(() => {});
  route();

  return {
    core, status: () => status, subscribe: changed.subscribe,
    attach(host) { shell = host; const w = waiting; waiting = []; for (const f of w) f(host); return () => { if (shell === host) shell = null; }; },
    preview: (what) => sound?.preview(what),
    exportPages: async (docId) => exportPages(core, docId),
    importFiles: async (files) => ({ docIds: await importFiles(core, files) }),
    async sendCopy(docId, line = null) {
      const d = core.doc(docId); if (!d) return;
      if (!d.text.trim()) return say("There’s nothing on this page to send yet.");
      const link = packPage(core, d, line).then((c) => `${SHARE_AT}#p=${c}`);
      try { await link; } catch { return say(line == null ? "This page is too long for a link. Export it instead." : "This is too long for a link."); }
      try { await copyText(link); } catch { return say("Your browser didn’t allow copying. Try again."); }
      say((await link).length > 4000 ? "Link copied. It’s a long one, so some chat apps may cut it short." : line == null ? "Link copied. The whole page is in it." : "Link copied. This line and what’s under it are in it, nothing else.");
    },
    live: {
      get available() { return sync.view.get().available; },
      shared: (docId, line = null) => !!(line == null ? sync.client.linked(docId) : sync.client.lineOf(docId, line)),
      async share(docId, line = null) {
        const d = core.doc(docId); if (!d) return;
        if (!d.text.trim()) return say("There’s nothing on this page to share yet.");
        const link = sync.act((c) => (line == null ? c.share(docId) : c.shareLine(docId, line)));
        try { await copyText(link); } catch { return say(await link.then(() => "Your browser didn’t allow copying. Try again.", (e: { status?: number }) => (e.status === 413 ? "That’s too long to share." : "Couldn’t reach the sync server.")), undefined, 6000); }
        if (line != null) {
          const r = sync.client.lineOf(docId, line);
          return say("Live link copied. Anyone with it can edit this line and what’s under it.", { label: "Stop sharing", run: () => void this.stop(docId, line, r) }, 9000, docId, `Live link to “${core.branchPage(d, line)?.name ?? "that line"}” copied.`);
        }
        say("Live link copied. Anyone with it can edit this page.", { label: "Stop sharing", run: () => void this.stop(docId) }, 9000, docId, `Live link to ${d.name ? `“${d.name}”` : "your untitled page"} copied. Anyone with it can edit that page.`);
      },
      paused: (docId, line) => (line == null ? null : sync.client.pausedLine(docId, line)),
      resume: (docId, line) => sync.act(async (c) => { const r = c.lineOf(docId, line); if (r) await c.resumeLine(r); }).then(() => say("Edited together again."), () => say("Still paused. The page just changed, or the server couldn’t be reached. Look again, then resume.", undefined, 7000)),
      viewed: (docId, line) => !!sync.client.viewOf(docId, line),
      lines: (docId) => [...new Set([...sync.client.together(docId), ...sync.client.linesOf(docId)])].filter((n) => n >= 0).sort((a, b) => a - b),
      async shareView(docId, line) {
        const d = core.doc(docId); if (!d) return;
        if (!d.text.trim()) return say("There’s nothing on this page to share yet.");
        const link = sync.act((c) => c.shareView(docId, line)), what = line == null ? "this page" : "this line and what’s under it";
        const why = (e: { status?: number }) => (e.status === 404 ? "This server can’t make view-only links yet." : e.status === 413 ? "That’s too long to share." : "Couldn’t reach the sync server.");
        try { await copyText(link); } catch { return say(await link.then(() => "Your browser didn’t allow copying. Try again.", why), undefined, 6000); }
        const r = sync.client.viewOf(docId, line), stop = { label: "End link", run: () => void this.stopView(docId, line, r) };
        say(`View-only link copied. Anyone with it can see ${what}.`, stop, 9000, docId, `View-only link to ${line == null ? (d.name ? `“${d.name}”` : "your untitled page") : `“${core.branchPage(d, line)?.name ?? "that line"}”`} copied.`);
      },
      stopView: (docId, line, link) => sync.act(async (c) => { const r = link ?? c.viewOf(docId, line); if (r) await c.stopView(r); }).then(() => say("That view-only link has ended."), () => say("Couldn’t reach the server, so the link still works.")),
      stop: (docId, line = null, link) => sync.act(async (c) => { const r = link ?? (line == null ? null : c.lineOf(docId, line)); if (r) await c.stopLine(r); else if (line == null) await c.stop(docId); }).then(() => say("No longer shared."), () => say("Couldn’t reach the server, so it’s still shared.")),
    },
    look: async (code, version) => (await import("@dynadoro/sync")).Sync.look((u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(25_000) }), code, version),
    watchView,
    presence: {
      peers: (docId) => sync.presence.get()[docId] ?? EMPTY_PEERS,
      subscribe: (fn) => sync.presence.subscribe(fn),
      setLine: (docId, line, words) => sync.setHere(docId, line, words),
      setAway: (docId) => sync.setAway(docId),
    },
    mentions: {
      people: (docId) => mentions.people(docId),
      unread: () => mentions.unread(),
      subscribe: (fn) => mentions.subscribe(fn),
      clear: (docId) => mentions.clear(docId),
      setViewing(docId) { viewingDocId = docId; if (docId && !document.hidden) mentions.clear(docId); },
    },
    openLink, SyncSettings: syncRows.Rows, DeviceSettings: deviceRows.Rows, inside,
    stop() { off.abort(); unwatch(); clock?.stop(); push.stop(); sync.stop(); updates.stop(); device.stop(); sound?.stop(); keeper.close(); tabs.close(); },
  };
}
