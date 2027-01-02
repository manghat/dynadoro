import { Merge, Sync, type WsChannel } from "@dynadoro/sync";
import { live, type Live } from "@/state/live";
import type { PeerPresence } from "@/shell/ports";
export { resolvePeerLine } from "./presence-line";

const COLORS = ["#2563eb", "#0d9488", "#9333ea", "#db2777", "#4f46e5", "#0891b2"] as const;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const THROTTLE_MS = 1050;

export function colorFor(personId: string): string {
  let h = 2166136261;
  for (let i = 0; i < personId.length; i++) h = Math.imul(h ^ personId.charCodeAt(i), 16777619);
  return COLORS[(h >>> 0) % COLORS.length]!;
}

export interface PresenceDeps {
  isEnabled(): boolean;
  isHidden(): boolean;
  getLink(docId: string): { s: string; r: string; k: string } | null;
  getDocIdByRoom(roomId: string): string | null;
  getMyPersonId(docId: string): string | null;
  getMyName(): string;
  getChannel(server: string, roomId: string): WsChannel | null;
}

export interface PresenceManager {
  readonly view: Live<Record<string, PeerPresence[]>>;
  onPeers(roomId: string, count: number, left?: string): void;
  onHere(roomId: string, from: string, data: string): void;
  onDisconnect(roomId: string): void;
  setLine(docId: string, line: number, words: string): void;
  setAway(docId: string): void;
  refresh(docId: string, force?: boolean): void;
  stop(): void;
}

interface PeerEntry extends PeerPresence {
  at: number;
}

export function createPresence(deps: PresenceDeps): PresenceManager {
  const view = live<Record<string, PeerPresence[]>>({});
  const peerCounts = new Map<string, number>();
  const peersByRoom = new Map<string, Map<string, PeerEntry>>();
  const lastSentAt = new Map<string, number>();
  const lastSentKey = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const pendingAway = new Set<string>();
  let current: { docId: string; line: number; words: string } = { docId: "", line: -1, words: "" };

  const publish = () => {
    const next: Record<string, PeerPresence[]> = {};
    for (const [roomId, map] of peersByRoom) {
      if (!map.size) continue;
      const docId = deps.getDocIdByRoom(roomId);
      if (!docId) continue;
      const myPid = deps.getMyPersonId(docId);
      // Deduplicate by personId so one person with two devices gets one pill (prefer active line, then latest).
      const byPerson = new Map<string, PeerEntry>();
      for (const entry of map.values()) {
        if (myPid && entry.personId === myPid) continue;
        const prev = byPerson.get(entry.personId);
        if (!prev || (entry.line >= 0 && prev.line < 0) || (entry.line >= 0 === prev.line >= 0 && entry.at >= prev.at)) {
          byPerson.set(entry.personId, entry);
        }
      }
      if (byPerson.size) {
        next[docId] = [...byPerson.values()].map(({ at: _at, ...peer }) => peer);
      }
    }
    if (!Merge.same(next, view.get())) view.set(next);
  };

  const cancelTimer = (roomId: string) => {
    const t = timers.get(roomId);
    if (t) {
      clearTimeout(t);
      timers.delete(roomId);
    }
    pendingAway.delete(roomId);
  };

  const sendAwayFor = (docId: string) => {
    if (!docId || !deps.isEnabled()) return;
    const link = deps.getLink(docId);
    if (!link) return;
    if (pendingAway.has(link.r)) return;
    cancelTimer(link.r);
    const hadSent = lastSentKey.delete(link.r);
    if (!hadSent) return;
    const count = peerCounts.get(link.r) ?? 0;
    if (count <= 1) return;
    const ch = deps.getChannel(link.s, link.r);
    if (!ch?.connected()) return;
    const personId = deps.getMyPersonId(docId);
    if (!personId) return;

    const dispatch = () => {
      pendingAway.delete(link.r);
      if (!ch.connected()) return;
      lastSentAt.set(link.r, Date.now());
      void Sync.sealHere(link.k, link.r, { personId, away: true }).then(
        (data) => {
          if (ch.connected()) {
            lastSentAt.set(link.r, Date.now());
            ch.send({ t: "here", data });
          }
        },
        () => {},
      );
    };

    const now = Date.now();
    const wait = (lastSentAt.get(link.r) ?? 0) + THROTTLE_MS - now;
    if (wait > 0) {
      pendingAway.add(link.r);
      timers.set(
        link.r,
        setTimeout(() => {
          timers.delete(link.r);
          pendingAway.delete(link.r);
          // Only send away if the user didn't already come back to this page while visible.
          if (deps.isHidden() || current.docId !== docId) dispatch();
        }, wait),
      );
    } else {
      dispatch();
    }
  };

  const sendNow = (docId: string, force: boolean) => {
    if (!deps.isEnabled() || deps.isHidden()) return;
    const link = deps.getLink(docId);
    if (!link) return;
    if (pendingAway.has(link.r)) cancelTimer(link.r);
    const count = peerCounts.get(link.r) ?? 0;
    if (count <= 1) return;
    const ch = deps.getChannel(link.s, link.r);
    if (!ch?.connected()) return;
    const personId = deps.getMyPersonId(docId);
    if (!personId) return;
    const name = deps.getMyName();
    const color = colorFor(personId);
    const line = current.docId === docId ? current.line : -1;
    const words = current.docId === docId ? current.words.slice(0, 120) : "";
    const key = `${personId}\0${name}\0${line}\0${words}`;
    if (!force && lastSentKey.get(link.r) === key) return;

    const now = Date.now();
    const prevAt = lastSentAt.get(link.r) ?? 0;
    const wait = prevAt + THROTTLE_MS - now;
    if (wait > 0) {
      if (!timers.has(link.r)) {
        timers.set(
          link.r,
          setTimeout(() => {
            timers.delete(link.r);
            sendNow(docId, force);
          }, wait),
        );
      }
      return;
    }

    lastSentAt.set(link.r, now);
    lastSentKey.set(link.r, key);
    void Sync.sealHere(link.k, link.r, { personId, name, color, line, words }).then(
      (data) => {
        if (!deps.isHidden() && current.docId === docId && ch.connected()) {
          lastSentAt.set(link.r, Date.now());
          ch.send({ t: "here", data });
        }
      },
      () => {},
    );
  };

  return {
    view,
    onPeers(roomId, count, left) {
      const prev = peerCounts.get(roomId) ?? 0;
      peerCounts.set(roomId, count);
      const map = peersByRoom.get(roomId);
      if (count <= 1) {
        if (map?.size) {
          map.clear();
          publish();
        }
      } else if (left && map?.delete(left)) {
        publish();
      }
      // A newcomer joined -> prompt existing peers to resend their `here` frame.
      if (count > 1 && count > prev) {
        const docId = deps.getDocIdByRoom(roomId);
        if (docId && current.docId === docId) sendNow(docId, true);
      }
    },
    onHere(roomId, from, data) {
      const docId = deps.getDocIdByRoom(roomId);
      if (!docId) return;
      const link = deps.getLink(docId);
      if (!link || link.r !== roomId) return;
      void Sync.openHere(link.k, roomId, data).then(
        (raw) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
          const p = raw as Record<string, unknown>;
          if (p.away === true) {
            if (peersByRoom.get(roomId)?.delete(from)) publish();
            return;
          }
          const personId = typeof p.personId === "string" && /^[\w-]{4,40}$/.test(p.personId) ? p.personId : from;
          const myPid = deps.getMyPersonId(docId);
          if (myPid && personId === myPid) {
            if (peersByRoom.get(roomId)?.delete(from)) publish();
            return;
          }
          const name = typeof p.name === "string" ? p.name.replace(/[\r\n\t]+/g, " ").trim().slice(0, 40) : "";
          const color = typeof p.color === "string" && HEX_RE.test(p.color) ? p.color : colorFor(personId);
          const line = typeof p.line === "number" && Number.isInteger(p.line) && p.line >= -1 && p.line < 100_000 ? p.line : -1;
          const words = typeof p.words === "string" ? p.words.slice(0, 160) : "";
          let map = peersByRoom.get(roomId);
          if (!map) {
            map = new Map();
            peersByRoom.set(roomId, map);
          }
          map.set(from, { clientId: from, personId, name, color, line, words, at: Date.now() });
          publish();
        },
        () => {},
      );
    },
    onDisconnect(roomId) {
      peerCounts.delete(roomId);
      lastSentKey.delete(roomId);
      cancelTimer(roomId);
      if (peersByRoom.delete(roomId)) publish();
    },
    setLine(docId, line, words) {
      const prevDoc = current.docId;
      current = { docId, line, words };
      if (prevDoc && prevDoc !== docId) sendAwayFor(prevDoc);
      sendNow(docId, false);
    },
    setAway(docId) {
      sendAwayFor(docId);
    },
    refresh(docId, force = false) {
      const prevDoc = current.docId;
      if (prevDoc && prevDoc !== docId) {
        current = { docId, line: -1, words: "" };
        sendAwayFor(prevDoc);
      } else if (current.docId !== docId) {
        current = { docId, line: -1, words: "" };
      }
      sendNow(docId, force);
    },
    stop() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      peersByRoom.clear();
      peerCounts.clear();
      view.set({});
    },
  };
}
