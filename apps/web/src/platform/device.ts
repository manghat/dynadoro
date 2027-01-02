// What this device can do: be installed, show notifications, keep its screen on, keep what's stored. Each is asked for
// at the moment it helps, once.
import type { Core } from "@dynadoro/core";
import { live, type Live } from "@/state/live";
import type { Store } from "@/state/store";

export interface Prefs { awake: boolean; asked: Partial<Record<"install" | "notify" | "sync", number>> }
export interface DeviceView {
  ios: boolean; installed: boolean; /** The browser can install it from a button here. */ canInstall: boolean;
  notify: "on" | "ask" | "blocked" | "needs-install" | "never"; wakeLock: boolean; kept: boolean; prefs: Prefs;
}
export interface NotifyOptions {
  tag?: string;
  silent?: boolean;
  docId?: string;
}
export interface Device {
  readonly view: Live<DeviceView>;
  install(): Promise<boolean>;
  askNotify(): Promise<boolean>;
  notify(title: string, body: string, opts?: NotifyOptions): void;
  setAwake(on: boolean): void;
  /** Said no, or done: don't offer it again. */
  asked(what: keyof Prefs["asked"]): void;
  start(): Promise<void>; stop(): void;
}
interface InstallEvent extends Event { prompt(): Promise<{ outcome: "accepted" | "dismissed" }> }
// Chrome says this once, early: listen from the moment the script loads.
let install: InstallEvent | null = null, onInstall = () => {};
if (typeof window !== "undefined") {
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e as InstallEvent; onInstall(); });
  addEventListener("appinstalled", () => { install = null; onInstall(); });
}

export function createDevice(o: { core: Core; store: Store }): Device {
  const { core, store } = o;
  // An iPad says it's a Mac, but no Mac has a touch screen.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const alone = matchMedia("(display-mode: standalone)");
  let prefs: Prefs = { awake: true, asked: {} }, kept = false, lock: WakeLockSentinel | null = null, locking = false;
  const installed = () => alone.matches || (navigator as { standalone?: boolean }).standalone === true;
  const notifyState = (): DeviceView["notify"] => {
    if (!("Notification" in window)) return ios && !installed() ? "needs-install" : "never";
    return Notification.permission === "granted" ? "on" : Notification.permission === "denied" ? "blocked" : "ask";
  };
  const look = (): DeviceView => ({ ios, installed: installed(), canInstall: !!install && !installed(), notify: notifyState(), wakeLock: "wakeLock" in navigator, kept, prefs });
  const view = live<DeviceView>(look()), show = () => view.set(look());
  const save = (p: Prefs) => { prefs = p; void store.set("device", p).catch(() => {}); show(); };

  async function awake() {
    const want = prefs.awake && !document.hidden && core.state.settings.focusMode && core.state.run?.phase === "running";
    if (locking || !("wakeLock" in navigator)) return;
    if (!want) { const l = lock; lock = null; await l?.release().catch(() => {}); return; }
    if (lock && !lock.released) return;
    locking = true;
    try { lock = await navigator.wakeLock.request("screen"); } catch { lock = null; /* low battery */ } finally { locking = false; }
  }
  // Once there's writing worth keeping, ask the browser not to clear it when space runs out.
  let edits = 0;
  async function keep(why: string) {
    if (kept || why !== "local" || ++edits !== 5 || !navigator.storage?.persist) return;
    kept = await navigator.storage.persist().catch(() => false); show();
  }
  const off = new AbortController(); let unsubscribe = () => {};
  return {
    view,
    async install() {
      const e = install; if (!e) return false;
      const { outcome } = await e.prompt(); install = null; show();
      return outcome === "accepted";
    },
    async askNotify() {
      if (!("Notification" in window)) return false;
      if (Notification.permission === "default") await Notification.requestPermission();
      show(); return Notification.permission === "granted";
    },
    notify(title, body, opts) {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      // Silent by default for timer: the chime is ours. Mentions pass their own tag and docId.
      const options = {
        body,
        tag: opts?.tag ?? "dynadoro-run",
        silent: opts?.silent ?? true,
        icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
        badge: `${import.meta.env.BASE_URL}icons/badge.png`,
        data: opts?.docId ? { go: "page", docId: opts.docId } : { go: "run" },
      };
      void (async () => {
        const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
        if (reg?.active) return reg.showNotification(title, options);
        const n = new Notification(title, options);
        n.onclick = () => {
          focus();
          n.close();
          if (opts?.docId) dispatchEvent(new CustomEvent("dynadoro:open-page", { detail: opts.docId }));
          else dispatchEvent(new Event("dynadoro:run"));
        };
      })().catch(() => {});
    },
    setAwake(on) { save({ ...prefs, awake: on }); void awake(); },
    asked(what) { save({ ...prefs, asked: { ...prefs.asked, [what]: Date.now() } }); },
    async start() {
      onInstall = show; alone.addEventListener("change", show, { signal: off.signal });
      document.addEventListener("visibilitychange", () => { show(); void awake(); }, { signal: off.signal });
      unsubscribe = core.subscribe((why) => { void awake(); void keep(why); });
      const saved = await store.get<Prefs>("device").catch(() => undefined);
      if (saved) prefs = { awake: saved.awake !== false, asked: saved.asked ?? {} };
      kept = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
      show(); void awake();
    },
    stop() { off.abort(); unsubscribe(); onInstall = () => {}; void lock?.release().catch(() => {}); },
  };
}
