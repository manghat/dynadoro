// What sits between the shipped sync client and the network and disk. It covers one gap the client can't see: a write
// that reached the server while its answer didn't reach us (the tab was killed, the train went into a tunnel). The
// client would then merge against what was agreed before that write, take its own lines for someone else's, and an edit
// made to one of them since would come back twice. So the write is noted before it's sent; if the server turns out to
// hold exactly those bytes, they are what both sides last agreed on. There's a note per address (the account, and each live
// link), since one can answer while another doesn't. Until an address's note is settled, nothing is read or merged there:
// that would be the doubling this is here to stop.
import { Sync } from "./index";

/** Writes sent and not yet answered: address → data. It's sealed with a random nonce, so equal bytes mean the same write. */
type Notes = Record<string, string>;
export interface WireStorage {
  /** The client's own state (one JSON string), and the notes above. Both are saved with the pages, in one transaction. */
  state: string | null; sent: string | null;
  /** Something above changed: save soon. */
  changed(): void;
  /** Resolves once everything is on disk. */
  flush(): Promise<void>;
}
export interface Wire {
  storage: { get(): string | null; set(s: string): void };
  fetch: typeof fetch;
  /** Call before each round. True if the client has to `reload()`. A server that can't be reached keeps its note, and only
   *  its own addresses wait. */
  settle(): Promise<boolean>;
}
const TIMEOUT = 25_000, GRACE = 1000; // how long a round waits for word of an earlier write
const KEPT = /\/api\/(vault|rooms\/[\w-]+)$/;
function readNotes(sent: string | null): Notes {
  try {
    const n = JSON.parse(sent ?? "{}") as Notes;
    return typeof n.url === "string" && typeof n.data === "string" ? { [n.url]: n.data } : n; // one note, as it was first saved
  } catch { return {}; }
}
/** What an address's writes are sealed with, and the page if it's a live link. Null: signed out, locked, or the link is gone. */
function ownerOf(st: State, url: string): { key: string; page?: string } | null {
  const a = st.account; if (a && url === `${a.server}/api/vault`) return a.key ? { key: a.key } : null;
  const page = Object.keys(st.links ?? {}).find((id) => url === `${st.links![id]!.s}/api/rooms/${st.links![id]!.r}`);
  return page ? { key: st.links![page]!.k, page } : null;
}

type Said = { base: unknown; version: number } | "stale" | null;
export function createWire(o: {
  disk: WireStorage; fetch: typeof fetch; /** False once another tab has taken over. */ allowed(): boolean;
  /** A slow server has said what became of an earlier write: time for a round. */ ready?(): void;
}): Wire {
  const { disk } = o, answered = new Set<string>();
  // Questions about earlier writes, by address. One that hangs goes on by itself, and a later round uses its answer.
  const asked = new Map<string, { data: string; said?: Said; done: Promise<void> }>();
  const state = (): State => { try { return JSON.parse(disk.state ?? "{}") as State; } catch { return {}; } };
  const keep = (n: Notes) => { disk.sent = Object.keys(n).length ? JSON.stringify(n) : null; };
  const send = async (url: string, init: RequestInit = {}) => {
    if (!o.allowed()) throw new TypeError("another tab is syncing");
    const res = await o.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
    // The body too, so that a connection lost half way through counts as lost, and one that hangs ends.
    const body = await res.text();
    if (!o.allowed()) throw new TypeError("another tab is syncing");
    return new Response(res.status === 204 ? null : body, { status: res.status, headers: res.headers });
  };
  /** What this address and this device last agreed on, "stale" if the note says nothing any more, null if it can't be known yet. */
  async function ask(url: string, data: string, st: State): Promise<Said> {
    const owner = ownerOf(st, url); if (!owner) return "stale";
    try {
      const res = await send(`${url}?v=0`, { cache: "no-store", headers: owner.page ? {} : { authorization: `Bearer ${st.account!.token}` } });
      // Signed out, link ended: the client finds that out for itself in a moment.
      if (!res.ok) return res.status >= 500 || res.status === 429 ? null : "stale";
      const got = (await res.json()) as { version: number; data?: string };
      return got.data === data ? { base: await Sync.open(owner.key, got.data), version: got.version } : "stale";
    } catch { return null; }
  }
  return {
    storage: {
      get: () => disk.state,
      set(s) {
        disk.state = s;
        // The client writes down the new agreement right after the answer, so its note goes in the same transaction.
        if (answered.size) { const n = readNotes(disk.sent); for (const url of answered) delete n[url]; answered.clear(); keep(n); }
        disk.changed();
      },
    },
    fetch: (async (input: string, init: RequestInit = {}) => {
      const url = input.split("?")[0]!, method = init.method ?? "GET";
      if (!KEPT.test(url) || (method !== "GET" && method !== "PUT")) return send(input, init);
      if (!answered.has(url) && readNotes(disk.sent)[url] !== undefined && ownerOf(state(), url)) throw new TypeError("an earlier write there isn't settled");
      if (method === "GET") return send(input, init);
      const { data } = JSON.parse(String(init.body)) as { data: string };
      answered.delete(url); keep({ ...readNotes(disk.sent), [url]: data });
      disk.changed();
      await disk.flush().catch(() => {}); // a full disk is no reason to stop sending
      const res = await send(input, init);
      // Something on the way may give up on a write the server did take: not an answer.
      if (res.status < 500) answered.add(url);
      return res;
    }) as typeof fetch,
    async settle() {
      const open = Object.entries(readNotes(disk.sent)).filter(([url]) => !answered.has(url)); if (!open.length) return false;
      const was = state(); let late = false; const fresh: Promise<void>[] = [];
      for (const [url, data] of open) {
        if (asked.get(url)?.data === data) continue; // already waiting: this round doesn't wait again
        const q: { data: string; said?: Said; done: Promise<void> } = { data, done: Promise.resolve() };
        q.done = ask(url, data, was).then((said) => { q.said = said; if (late && asked.get(url) === q) o.ready?.(); });
        asked.set(url, q); fresh.push(q.done);
      }
      if (fresh.length) { let t: ReturnType<typeof setTimeout> | undefined; await Promise.race([Promise.all(fresh), new Promise((ok) => { t = setTimeout(ok, GRACE); })]); clearTimeout(t); }
      late = true;
      if (!o.allowed()) return false; // another tab has it now
      // Read again: the state may have changed while they were asked.
      const n = readNotes(disk.sent), st = state(); let agreed = false, settled = false;
      for (const [url, { data, said }] of asked) {
        if (said === undefined) continue;
        asked.delete(url); if (!said || n[url] !== data) continue; // no answer: asked again next round
        delete n[url]; settled = true;
        const owner = said === "stale" ? null : ownerOf(st, url); if (!owner || said === "stale") continue;
        if (owner.page) (st.rooms ??= {})[owner.page] = { base: said.base, version: said.version };
        else { st.base = said.base; st.version = said.version; }
        agreed = true;
      }
      if (agreed) disk.state = JSON.stringify(st);
      if (settled) { keep(n); disk.changed(); }
      return agreed;
    },
  };
}
interface State {
  account?: { server: string; token: string; key: string | null } | null; base?: unknown; version?: number;
  links?: Record<string, { s: string; r: string; k: string }>; rooms?: Record<string, { base: unknown; version: number }>;
  [more: string]: unknown;
}
