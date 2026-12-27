// What sits between the shipped sync client and the network and disk. It covers one gap the client can't see: a write
// that reached the server while its answer didn't reach us (the tab was killed, the train went into a tunnel). The
// client would then merge against what was agreed before that write, take its own lines for someone else's, and an edit
// made to one of them since would come back twice. So the write is noted before it's sent; if the server turns out to
// hold exactly those bytes, they are what both sides last agreed on.
import { Sync } from "./index";

/** A write that was sent and not yet answered. `data` is sealed with a random nonce, so equal bytes mean the same write. */
interface Sent { url: string; data: string }
export interface WireStorage {
  /** The client's own state (one JSON string), and the note above. Both are saved with the pages, in one transaction. */
  state: string | null; sent: string | null;
  /** Something above changed: save soon. */
  changed(): void;
  /** Resolves once everything is on disk. */
  flush(): Promise<void>;
}
export interface Wire {
  storage: { get(): string | null; set(s: string): void };
  fetch: typeof fetch;
  /** Call before each round. True if the client has to `reload()`. Throws when the server can't be reached. */
  settle(): Promise<boolean>;
}
const TIMEOUT = 25_000;
const PUT = /\/api\/(vault|rooms\/([\w-]+))$/;

export function createWire(o: { disk: WireStorage; fetch: typeof fetch; /** False once another tab has taken over. */ allowed(): boolean }): Wire {
  const { disk } = o;
  let answered = false;
  const send = async (url: string, init: RequestInit = {}) => {
    if (!o.allowed()) throw new TypeError("another tab is syncing");
    const res = await o.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
    // The body too, so that a connection lost half way through counts as lost, and one that hangs ends.
    const body = await res.text();
    if (!o.allowed()) throw new TypeError("another tab is syncing");
    return new Response(res.status === 204 ? null : body, { status: res.status, headers: res.headers });
  };
  return {
    storage: {
      get: () => disk.state,
      set(s) {
        disk.state = s;
        // The client writes down the new agreement right after the answer, so the note goes in the same transaction.
        if (answered) { disk.sent = null; answered = false; }
        disk.changed();
      },
    },
    fetch: (async (input: string, init: RequestInit = {}) => {
      if (init.method !== "PUT" || !PUT.test(input)) return send(input, init);
      const { data } = JSON.parse(String(init.body)) as { data: string };
      disk.sent = JSON.stringify({ url: input, data } satisfies Sent); answered = false;
      disk.changed();
      await disk.flush().catch(() => {}); // a full disk is no reason to stop sending
      const res = await send(input, init);
      answered = true;
      return res;
    }) as typeof fetch,
    async settle() {
      if (!disk.sent || answered) return false;
      const forget = () => { disk.sent = null; disk.changed(); return false; };
      let sent: Sent, st: State;
      try { sent = JSON.parse(disk.sent) as Sent; st = JSON.parse(disk.state ?? "") as State; } catch { return forget(); }
      const m = PUT.exec(sent.url); if (!m) return forget();
      const page = m[2] ? Object.keys(st.links ?? {}).find((id) => st.links?.[id]?.r === m[2]) : undefined;
      const link = page ? st.links?.[page] : undefined, key = m[2] ? link?.k : st.account?.key;
      if (!key || (!m[2] && sent.url !== `${st.account?.server}/api/vault`)) return forget();
      const res = await send(`${sent.url}?v=0`, { cache: "no-store", headers: m[2] ? {} : { authorization: `Bearer ${st.account?.token}` } });
      // Signed out, link ended: the client finds that out for itself in a moment.
      if (!res.ok) { if (res.status >= 500 || res.status === 429) throw new TypeError("the server is busy"); return forget(); }
      const got = (await res.json()) as { version: number; data?: string };
      if (got.data !== sent.data) return forget();
      const agreed = await Sync.open(key, got.data);
      if (page) (st.rooms ??= {})[page] = { base: agreed, version: got.version };
      else { st.base = agreed; st.version = got.version; }
      disk.state = JSON.stringify(st); disk.sent = null; disk.changed();
      return true;
    },
  };
}
interface State {
  account?: { server: string; token: string; key: string | null } | null; base?: unknown; version?: number;
  links?: Record<string, { r: string; k: string }>; rooms?: Record<string, { base: unknown; version: number }>;
  [more: string]: unknown;
}
