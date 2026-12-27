// New versions. One waits until nobody is typing or timing in any tab, then takes over and the page reloads with
// everything saved. Nobody quiet for long? It's there the next time the app opens anyway.
import { live, type Live } from "@/state/live";

export interface Updates { readonly ready: Live<boolean>; /** Now, because someone asked. */ apply(): void; start(): void; stop(): void }
const BUSY = "dynadoro-busy", QUIET_MS = 60_000;

export function createUpdates(o: { timing(): boolean; flush(): Promise<void> }): Updates {
  const ready = live(false), off = new AbortController();
  let reg: ServiceWorkerRegistration | undefined, every: ReturnType<typeof setInterval> | undefined, touched = Date.now(), release: (() => void) | null = null, asked = false, reloading = false, had = false;
  const mine = () => o.timing() || (!document.hidden && Date.now() - touched < QUIET_MS);
  // While this tab is in use it holds a shared lock; whoever wants to update has to get it alone.
  let holding: Promise<unknown> = Promise.resolve();
  function hold() {
    if (!navigator.locks) return;
    if (mine() && !release) {
      const kept = new Promise<void>((ok) => { release = ok; });
      holding = navigator.locks.request(BUSY, { mode: "shared" }, () => kept).catch(() => {});
    } else if (!mine() && release) { release(); release = null; }
  }
  async function whenQuiet() {
    hold();
    if (!reg?.waiting || mine()) return;
    if (!navigator.locks) { if (document.hidden) await swap(); return; }
    await holding; // our own hold has to be gone first
    await navigator.locks.request(BUSY, { ifAvailable: true }, async (l) => { if (l && !mine()) await swap(); });
  }
  async function swap() {
    try { await o.flush(); } catch { return; /* not saved: not now */ }
    reg?.waiting?.postMessage("skip-waiting");
  }
  return {
    ready,
    apply() { asked = true; void swap(); },
    start() {
      const sw = navigator.serviceWorker; if (!sw || !import.meta.env.PROD) return;
      had = !!sw.controller;
      for (const t of ["keydown", "pointerdown"]) addEventListener(t, () => { touched = Date.now(); hold(); }, { capture: true, signal: off.signal });
      sw.addEventListener("controllerchange", () => {
        // The first worker taking charge of a page it didn't load changes nothing on it.
        if (!had) { had = true; return; }
        if (reloading) return;
        // Asked for, or quiet: now. Otherwise this tab carries on as it is and gets the new version when it's next opened.
        if (asked || !mine()) { reloading = true; void o.flush().then(() => location.reload(), () => { reloading = false; }); }
      }, { signal: off.signal });
      const see = () => ready.set(!!reg?.waiting && !!sw.controller);
      void sw.register(`${import.meta.env.BASE_URL}sw.js`).then((r) => {
        reg = r; see();
        r.addEventListener("updatefound", () => { const w = r.installing; w?.addEventListener("statechange", see); });
      }).catch(() => {});
      let n = 0;
      every = setInterval(() => { void whenQuiet(); if (++n % 120 === 0) void reg?.update().catch(() => {}); }, 30_000);
      document.addEventListener("visibilitychange", () => { touched = document.hidden ? 0 : Date.now(); void whenQuiet(); }, { signal: off.signal });
    },
    stop() { off.abort(); clearInterval(every); release?.(); },
  };
}
