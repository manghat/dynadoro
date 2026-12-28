// push.ts, fetched just after the page is up, so it doesn't slow the first screen. Until it's here this stands in for
// it, and what happened meanwhile is passed on. If it can't be fetched the rest of the app doesn't notice.
import { live, type Live } from "@/state/live";
import type { Pusher, PusherParts, PushView } from "./push";

export type LatePusher = Omit<Pusher, "answer" | "start"> & { start(): void };
type Code = Pick<typeof import("./push"), "createPusher">;
const AFTER = 500, AGAIN = 15_000;

export function latePusher(o: Omit<PusherParts, "opened">, load: () => Promise<Code> = () => import("./push")): LatePusher {
  const view = live<PushView>({ can: typeof PushManager !== "undefined" || !!o.registration ? "unknown" : "never", on: true });
  let real: Pusher | null = null, coming: Promise<Pusher | null> | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  let mine = false, opened = Date.now(), stopped = false;
  const off = new AbortController();

  /** Null if it didn't come. It's asked for again in a while, when the connection is back, or when it's next needed. */
  function fetch(): Promise<Pusher | null> {
    clearTimeout(timer);
    return (coming ??= load().then(async ({ createPusher }) => {
      if (stopped) return null;
      const p = createPusher({ ...o, opened }), show = () => view.set(p.view.get());
      real = p; p.view.subscribe(show);
      if (mine) p.touched(); // first: the app may be closing
      await p.start(); show();
      // Asked now, so the switch is already there when Settings opens, and the first Start has one thing less to wait for.
      if (!stopped && o.allowed()) p.look();
      return p;
    }).catch(() => { if (!real) { coming = null; if (!stopped) later(AGAIN); } return real; }));
  }
  function later(ms: number) { clearTimeout(timer); timer = setTimeout(() => void fetch(), ms); }

  return {
    view: view as Live<PushView>,
    touched() { if (real) real.touched(); else { mine = true; void fetch(); } },
    check() { real?.check(); }, // it looks at everything when it starts
    async setOn(on) { await (await fetch())?.setOn(on); },
    look() { if (real) real.look(); else void fetch().then((p) => p?.look()); },
    start() {
      document.addEventListener("visibilitychange", () => {
        if (real) return;
        if (document.hidden) void fetch(); else opened = Date.now(); // hidden: it may be about to close
      }, { signal: off.signal });
      addEventListener("online", () => { if (!real) void fetch(); }, { signal: off.signal });
      // The service worker asks whether this page rang. It waits a moment, and with no answer it rings.
      navigator.serviceWorker?.addEventListener("message", (e: MessageEvent<{ ends?: unknown } | null>) => {
        const at = e.data?.ends, port = e.ports[0]; if (typeof at !== "number" || !port) return;
        if (real) port.postMessage(real.answer(at)); else void fetch().then((p) => { if (p) port.postMessage(p.answer(at)); });
      }, { signal: off.signal });
      later(AFTER);
    },
    stop() { stopped = true; clearTimeout(timer); off.abort(); real?.stop(); },
  };
}
