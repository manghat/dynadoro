// Several tabs of the app: one keeps the clock, rings and syncs, the rest follow. The one in front of you leads. It
// takes over from a tab in the background rather than asking, because a background tab may be asleep (a phone freezes
// them) and would never answer. The database remembers who leads, so a tab that lost its place can't write sync state.
export interface Tabs {
  readonly id: string;
  leading(): boolean;
  /** Resolves once this tab leads. Anything that changes the session or a link goes through here first. */
  lead(): Promise<void>;
  /** Tell the others something was saved. */
  saved(rev: number): void;
  stepDown(): void;
  close(): void;
}
interface Host { /** Read what the last leader left. */ onLead(): Promise<void>; /** It's this tab's now. */ onLed(): void; onFollow(): void; onSaved(rev: number): void; claim(tab: string, at: number, still: () => boolean): Promise<boolean> }
type Msg = { from: string; saved?: number; leads?: true };
const LOCK = "dynadoro-lead";

export function createTabs(host: Host, id = Math.random().toString(36).slice(2, 12), w: Window & typeof globalThis = window): Tabs {
  const locks = w.navigator.locks as LockManager | undefined;
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("dynadoro") : null;
  let leading = false, taking: Promise<void> | null = null, release: (() => void) | null = null, queue: AbortController | null = null, closed = false;
  // Goes up whenever the lead is taken or lost, so a take that was overtaken while it waited for the disk knows it.
  let term = 0;

  const follow = () => {
    term++;
    release?.(); release = null;
    if (leading) { leading = false; host.onFollow(); }
    if (!closed) line();
  };
  async function take(): Promise<void> {
    const mine = ++term, at = Date.now(), still = () => mine === term && !closed;
    const lost = () => new DOMException("another tab took the lead", "AbortError");
    if (!(await host.claim(id, at, still)) || !still()) throw lost();
    await host.onLead();
    if (!still()) throw lost();
    leading = true; host.onLed();
    channel?.postMessage({ from: id, leads: true } satisfies Msg);
  }
  /** Hold the lock until someone takes it. Resolves when this tab leads, not when it stops. */
  const hold = (options: LockOptions) => new Promise<void>((ok, no) => {
    locks!.request(LOCK, options, async () => {
      const kept = new Promise<void>((r) => { release = r; });
      await take(); ok();
      await kept;
    }).catch((e: unknown) => { no(e); if ((e as Error)?.name === "AbortError" && !options.signal?.aborted) follow(); });
  });
  /** Wait in line, for when the leader is closed. */
  function line() {
    if (!locks || queue) return;
    const mine = (queue = new AbortController());
    hold({ signal: mine.signal }).then(() => { if (queue === mine) queue = null; }, () => { if (queue === mine) queue = null; });
  }
  function lead(): Promise<void> {
    if (leading || closed) return Promise.resolve();
    if (taking) return taking;
    queue?.abort(); queue = null;
    taking = (locks ? hold({ steal: true }) : take()).finally(() => { taking = null; });
    return taking;
  }
  const inFront = () => { if (!w.document.hidden) lead().catch(() => {}); };
  if (channel) channel.onmessage = (e: MessageEvent<Msg>) => {
    if (e.data.from === id) return;
    if (e.data.leads && !locks) follow();
    if (e.data.saved != null) host.onSaved(e.data.saved);
  };
  w.addEventListener("focus", inFront);
  w.document.addEventListener("visibilitychange", inFront);
  if (w.document.hidden) line();
  return {
    id, leading: () => leading, lead,
    saved: (rev) => channel?.postMessage({ from: id, saved: rev } satisfies Msg),
    stepDown: () => { if (leading) follow(); },
    close() { closed = true; term++; queue?.abort(); release?.(); leading = false; channel?.close(); w.removeEventListener("focus", inFront); w.document.removeEventListener("visibilitychange", inFront); },
  };
}
