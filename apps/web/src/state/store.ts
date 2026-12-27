// The disk: one IndexedDB database. Pages and the sync client's state are always written in the same transaction, so
// "what I have" and "what was last agreed" can't come apart. Every write says which revision it was made against; if
// another tab wrote since, nothing is written and the caller merges first.
import type { Pack } from "./pack";

export interface Head { rev: number; /** The tab that keeps the clock and syncs. Only it may write sync state. */ leader: string | null; /** When it was given the lead. */ at?: number }
export interface SyncState { state: string | null; sent: string | null }
export interface Stored { head: Head; pack: Pack; sync: SyncState }
export interface Write { rev: number; tab: string; base: Pack | null; pack: Pack; sync: SyncState | null; also?: Record<string, unknown>; /** Take the lead with this write, and undo all of it if it doesn't read back the same. */ moving?: boolean }
export type Wrote = { ok: true; rev: number; led: boolean } | { ok: false };

export interface Store {
  read(): Promise<Stored | null>;
  write(w: Write): Promise<Wrote>;
  /** This tab leads, given the lead at `at`. False (and nothing changes) if a later claim got here first, or if by the
   * time the disk is ours `still` says the lead is gone. */
  claim(tab: string, at?: number, still?: () => boolean): Promise<boolean>;
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

/** A time ahead of the clock is from before the clock was set back: it settles nothing. */
const outranked = (head: Head, at: number) => (head.at ?? 0) > at && head.at! <= Date.now();
const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function openStore(name = "dynadoro", idb: IDBFactory = indexedDB): Promise<Store> {
  let db: IDBDatabase | null = null;
  const connect = () => new Promise<IDBDatabase>((ok, no) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("pages"); r.result.createObjectStore("kv"); };
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const d = r.result;
      d.onversionchange = () => d.close();
      d.onclose = () => { if (db === d) db = null; };
      ok(d);
    };
  });
  // Resolves when the transaction is complete, not when its last request is. Safari drops the connection of an app
  // that was in the background for a while: open it again, once.
  async function tx<T>(mode: IDBTransactionMode, body: (pages: IDBObjectStore, kv: IDBObjectStore, t: IDBTransaction) => Promise<T>, again = true): Promise<T> {
    let t: IDBTransaction;
    try { db ??= await connect(); t = db.transaction(["pages", "kv"], mode); }
    catch (e) { db = null; if (!again) throw e; return tx(mode, body, false); }
    const done = new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onabort = () => no(t.error ?? new DOMException("aborted", "AbortError")); });
    done.catch(() => {});
    try {
      const out = await body(t.objectStore("pages"), t.objectStore("kv"), t);
      await done;
      return out;
    } catch (e) {
      try { t.abort(); } catch { /* already over */ }
      const why = t.error ?? e;
      if (again && why instanceof DOMException && (why.name === "UnknownError" || why.name === "InvalidStateError")) { db = null; return tx(mode, body, false); }
      throw why;
    }
  }
  await tx("readonly", (_p, kv) => wait(kv.count()));

  return {
    read: () => tx("readonly", async (pages, kv) => {
      const [head, rest, state, sent, ids, all] = await Promise.all([wait(kv.get("head")), wait(kv.get("rest")), wait(kv.get("sync")), wait(kv.get("sent")), wait(pages.getAllKeys()), wait(pages.getAll())]);
      if (!head || typeof rest !== "string") return null;
      return { head: head as Head, pack: { rest, pages: Object.fromEntries(ids.map((id, i) => [String(id), all[i] as string])) }, sync: { state: (state as string) ?? null, sent: (sent as string) ?? null } };
    }),
    write: (w) => tx<Wrote>("readwrite", async (pages, kv) => {
      const head = ((await wait(kv.get("head"))) as Head | undefined) ?? { rev: 0, leader: null };
      if (head.rev !== w.rev) return { ok: false };
      if (w.moving) { head.leader = w.tab; head.at = Date.now(); }
      const led = head.leader === w.tab, rev = head.rev + 1;
      for (const [id, s] of Object.entries(w.pack.pages)) if (w.base?.pages[id] !== s) pages.put(s, id);
      for (const id of Object.keys(w.base?.pages ?? {})) if (!(id in w.pack.pages)) pages.delete(id);
      if (w.base?.rest !== w.pack.rest) kv.put(w.pack.rest, "rest");
      if (w.sync && led) { kv.put(w.sync.state, "sync"); kv.put(w.sync.sent, "sent"); }
      for (const [k, v] of Object.entries(w.also ?? {})) kv.put(v, k);
      kv.put({ ...head, rev } satisfies Head, "head");
      if (w.moving) {
        const [rest, state, ids, all] = await Promise.all([wait(kv.get("rest")), wait(kv.get("sync")), wait(pages.getAllKeys()), wait(pages.getAll())]);
        const same = rest === w.pack.rest && (state ?? null) === (w.sync?.state ?? null) && ids.length === Object.keys(w.pack.pages).length && ids.every((id, i) => all[i] === w.pack.pages[String(id)]);
        if (!same) throw new Error("the copy didn't read back the same");
      }
      return { ok: true, rev, led };
    }),
    claim: (tab, at = Date.now(), still = () => true) => tx("readwrite", async (_p, kv) => {
      const head = ((await wait(kv.get("head"))) as Head | undefined) ?? { rev: 0, leader: null };
      if (!still() || outranked(head, at)) return false;
      kv.put({ ...head, leader: tab, at } satisfies Head, "head");
      return true;
    }),
    get: <T,>(key: string) => tx("readonly", (_p, kv) => wait(kv.get(key)) as Promise<T | undefined>),
    set: (key, value) => tx("readwrite", async (_p, kv) => { kv.put(value, key); }),
  };
}

/** No database here (blocked, broken): the same thing in memory, so the app works and says it isn't keeping anything. */
export function memoryStore(): Store {
  let now: Stored | null = null, leader: string | null = null, since = 0;
  const kv = new Map<string, unknown>();
  return {
    read: async () => now && structuredClone(now),
    async write(w) {
      if ((now?.head.rev ?? 0) !== w.rev) return { ok: false };
      if (w.moving) { leader = w.tab; since = Date.now(); }
      const led = leader === w.tab, rev = w.rev + 1;
      now = { head: { rev, leader }, pack: structuredClone(w.pack), sync: w.sync && led ? { ...w.sync } : (now?.sync ?? { state: null, sent: null }) };
      for (const [k, v] of Object.entries(w.also ?? {})) kv.set(k, v);
      return { ok: true, rev, led };
    },
    async claim(tab, at = Date.now(), still = () => true) {
      if (!still() || outranked({ rev: 0, leader, at: since }, at)) return false;
      leader = tab; since = at; if (now) now.head.leader = tab;
      return true;
    },
    get: async <T,>(k: string) => kv.get(k) as T | undefined,
    set: async (k, v) => { kv.set(k, v); },
  };
}
