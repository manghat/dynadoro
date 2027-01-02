import { MD_CODE_RE, MENTION_RE, codeFences, linkSpans, plainText, stripMentions, type Doc } from "@dynadoro/core";
import { Merge } from "@dynadoro/sync/merge";
import type { MentionPerson } from "@/shell/ports";
import { colorFor } from "./presence-line";

export const EMPTY_MENTIONS: MentionPerson[] = [];
export const EMPTY_UNREAD: ReadonlySet<string> = new Set();

export interface RosterEntry {
  name?: string;
  removed?: boolean;
  updatedAt?: number;
}

/** Turn a collaborator's display name into a valid MENTION_RE base handle, or "" if it has no leading letter. */
export function baseHandle(name: string): string {
  const cleaned = String(name || "").trim();
  if (!cleaned) return "";
  for (const part of cleaned.split(/\s+/)) {
    const s = part.replace(/^[^\p{L}]+/u, "").replace(/[^\p{L}\p{N}_-]+/gu, "").toLowerCase();
    if (s && /^\p{L}/u.test(s)) return s.slice(0, 32);
  }
  return "";
}

/** Build deterministic `@handle`s for all active named people on a page; collisions become `@sam`, `@sam-2`, ... */
export function resolveMentionPeople(people: Record<string, RosterEntry> | null | undefined): MentionPerson[] {
  if (!people || typeof people !== "object") return EMPTY_MENTIONS;
  const named: Array<{ personId: string; name: string; base: string }> = [];
  for (const [personId, entry] of Object.entries(people)) {
    if (!entry || entry.removed) continue;
    const name = String(entry.name || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40);
    if (!name) continue;
    const base = baseHandle(name);
    if (!base) continue;
    named.push({ personId, name, base });
  }
  if (!named.length) return EMPTY_MENTIONS;
  named.sort((a, b) => (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0));
  const used = new Set<string>();
  return named.map(({ personId, name, base }) => {
    let handle = base;
    if (used.has(handle)) {
      let n = 2;
      while (used.has(`${base}-${n}`)) n++;
      handle = `${base}-${n}`;
    }
    used.add(handle);
    return { personId, name, handle, color: colorFor(personId) };
  });
}

function lineMentions(raw: string): string[] {
  if (!raw.includes("@")) return [];
  const noCode = raw.replace(MD_CODE_RE, (m) => " ".repeat(m.length));
  const links = linkSpans(noCode);
  const out: string[] = [];
  for (const m of noCode.matchAll(MENTION_RE)) {
    const x = m.index + m[1]!.length;
    const y = m.index + m[0].length;
    if (links.some(([a, b]) => x < b && y > a)) continue;
    out.push(m[2]!.toLowerCase());
  }
  return out;
}

function linesMentioning(text: string, handle: string): string[] {
  if (!handle || !text.includes("@")) return [];
  const raws = text.split("\n");
  const fences = codeFences(raws);
  const out: string[] = [];
  for (let i = 0; i < raws.length; i++) {
    if (fences[i]) continue;
    const raw = raws[i]!;
    if (lineMentions(raw).includes(handle)) out.push(raw.trim());
  }
  return out;
}

/** Return lines in `newText` that newly mention `@handle` compared to `oldText` (ignoring shifts and edits to already-mentioning lines). */
export function findNewMentions(oldText: string, newText: string, handle: string): string[] {
  const h = handle.toLowerCase();
  if (!h || oldText === newText) return [];
  const next = linesMentioning(newText, h);
  if (!next.length) return [];
  const prev = linesMentioning(oldText, h);
  if (!prev.length) return next;

  const prevUsed = Array.from({ length: prev.length }, () => false);
  const remNext: string[] = [];
  for (const line of next) {
    const idx = prev.findIndex((p, i) => !prevUsed[i] && p === line);
    if (idx >= 0) prevUsed[idx] = true;
    else remNext.push(line);
  }
  if (!remNext.length) return [];

  const remPrev = prev.filter((_, i) => !prevUsed[i]);
  if (!remPrev.length) return remNext;

  const prevFuzzyUsed = Array.from({ length: remPrev.length }, () => false);
  const added: string[] = [];
  for (const line of remNext) {
    const strippedNew = stripMentions(line);
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < remPrev.length; i++) {
      if (prevFuzzyUsed[i]) continue;
      const strippedOld = stripMentions(remPrev[i]!);
      if (!strippedNew || !strippedOld) continue;
      const s = Merge.score(strippedOld, strippedNew);
      if (s >= 0.5 && s > bestScore) {
        bestScore = s;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) prevFuzzyUsed[bestIdx] = true;
    else added.push(line);
  }
  return added;
}

function cleanPreview(line: string): string {
  const stripped = line
    .replace(/^[-*+]\s+\[(?: |x|X)\]\s*/, "")
    .replace(/^(?:✓|✔|\[x\])\s*/i, "")
    .replace(/^(?:[-*+•]|\d+[.)])\s+/, "")
    .replace(/^\/\/\s*>\s*/, "");
  const text = plainText(stripped).replace(/\s+/g, " ").trim() || line.trim();
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

export interface MentionsDeps {
  getDocs(): readonly Doc[];
  getActiveDocId(): string | null;
  isHidden(): boolean;
  isShared(docId: string): boolean;
  getRoomId(docId: string): string | null;
  getPeople(docId: string): Record<string, RosterEntry>;
  getMyPersonId(docId: string): string | null;
  getMyName(): string;
  notify(title: string, body: string, opts: { tag: string; silent: boolean; docId: string; roomId: string }): void;
}

export interface MentionsManager {
  people(docId: string): MentionPerson[];
  unread(): ReadonlySet<string>;
  subscribe(fn: () => void): () => void;
  clear(docId: string): void;
  onSyncedText(docId: string, oldText: string, newText: string): void;
  refresh(): void;
}

export function createMentions(deps: MentionsDeps): MentionsManager {
  const subs = new Set<() => void>();
  const cache = new Map<string, MentionPerson[]>();
  let unreadSet: ReadonlySet<string> = EMPTY_UNREAD;

  const emit = () => {
    for (const fn of subs) fn();
  };

  const effectivePeople = (docId: string): Record<string, RosterEntry> => {
    const raw = deps.getPeople(docId) || {};
    const myPid = deps.getMyPersonId(docId);
    const myName = deps.getMyName();
    if (myPid && myName && (!raw[myPid] || raw[myPid]!.removed || raw[myPid]!.name !== myName)) {
      return { ...raw, [myPid]: { ...raw[myPid], name: myName, removed: false } };
    }
    return raw;
  };

  const computeFor = (docId: string): MentionPerson[] => {
    if (!deps.isShared(docId)) return EMPTY_MENTIONS;
    return resolveMentionPeople(effectivePeople(docId));
  };

  const updateDoc = (docId: string): boolean => {
    const next = computeFor(docId);
    const prev = cache.get(docId) ?? EMPTY_MENTIONS;
    if (Merge.same(prev, next)) return false;
    if (next.length) cache.set(docId, next);
    else cache.delete(docId);
    return true;
  };

  const clear = (docId: string) => {
    if (!unreadSet.has(docId)) return;
    const next = new Set(unreadSet);
    next.delete(docId);
    unreadSet = next.size ? next : EMPTY_UNREAD;
    emit();
  };

  const refresh = () => {
    let changed = false;
    const docs = deps.getDocs();
    const alive = new Set<string>();
    for (const d of docs) {
      alive.add(d.id);
      if (updateDoc(d.id)) changed = true;
    }
    for (const id of cache.keys()) {
      if (!alive.has(id)) {
        cache.delete(id);
        changed = true;
      }
    }
    if (unreadSet.size) {
      const active = !deps.isHidden() ? deps.getActiveDocId() : null;
      let drop = false;
      for (const id of unreadSet) {
        if (!alive.has(id) || !deps.isShared(id) || id === active) {
          drop = true;
          break;
        }
      }
      if (drop) {
        const next = new Set<string>();
        for (const id of unreadSet) {
          if (alive.has(id) && deps.isShared(id) && id !== active) next.add(id);
        }
        unreadSet = next.size ? next : EMPTY_UNREAD;
        changed = true;
      }
    }
    if (changed) emit();
  };

  const onSyncedText = (docId: string, oldText: string, newText: string) => {
    if (oldText === newText || !deps.isShared(docId)) return;
    const rosterChanged = updateDoc(docId);
    const myPid = deps.getMyPersonId(docId);
    const myName = deps.getMyName();
    if (!myPid || !myName) {
      if (rosterChanged) emit();
      return;
    }
    const list = cache.get(docId) ?? EMPTY_MENTIONS;
    const me = list.find((p) => p.personId === myPid);
    if (!me) {
      if (rosterChanged) emit();
      return;
    }
    const hits = findNewMentions(oldText, newText, me.handle);
    if (!hits.length) {
      if (rosterChanged) emit();
      return;
    }
    const viewingNow = !deps.isHidden() && deps.getActiveDocId() === docId;
    if (viewingNow) {
      if (rosterChanged) emit();
      return;
    }
    let unreadChanged = false;
    if (!unreadSet.has(docId)) {
      const next = new Set(unreadSet);
      next.add(docId);
      unreadSet = next;
      unreadChanged = true;
    }
    if (rosterChanged || unreadChanged) emit();
    const doc = deps.getDocs().find((d) => d.id === docId);
    const pageTitle = doc?.name?.trim() || (doc?.kind === "plan" ? "Untitled plan" : "Untitled project");
    const roomId = deps.getRoomId(docId) || docId;
    deps.notify(`Mentioned on ${pageTitle}`, cleanPreview(hits[0]!), {
      tag: `dynadoro-mention-${roomId}`,
      silent: false,
      docId,
      roomId,
    });
  };

  return {
    people(docId: string) {
      if (!cache.has(docId)) {
        const list = computeFor(docId);
        if (list.length) cache.set(docId, list);
        return list;
      }
      return cache.get(docId) ?? EMPTY_MENTIONS;
    },
    unread: () => unreadSet,
    subscribe(fn: () => void) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    clear,
    onSyncedText,
    refresh,
  };
}
