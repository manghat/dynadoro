// What the page and the service worker share about pushes: the next few block ends, and the words that go with each,
// locked with a key that never leaves this device. The server passes them on and can't read them.
import type { TimelineEntry } from "@dynadoro/core";

export interface End { at: number; title: string; body: string; /** The chime is off: show it, don't sound it. */ quiet?: boolean }
/** What the server was last told: `ends` are to be rung as plan `gen` of `timer`. */
export interface Posted { server: string; timer: string; gen: string; endpoint: string; ends: End[] }
/** Kept in this browser's database under "push". */
export interface PushRecord { key: CryptoKey; /** This device's timer, when there's no account. */ id: string; on: boolean; posted: Posted | null }
/** What an open page says about an end. "rang": heard or shown there. "elsewhere": another device rings.
 *  "changed": it isn't due any more. null: this page can't tell, or couldn't be heard. */
export type Answer = "rang" | "elsewhere" | "changed" | null;

const MAX = 40, AHEAD = 19 * 36e5, PAD = 256, FULL = 3 * PAD;
/** The server takes 40 ends, up to 20 hours ahead. */
export function upcoming(line: TimelineEntry[], now: number, quiet = false): End[] {
  const out: End[] = [];
  for (const e of line) {
    if (e.endAt <= now + 500) continue;
    if (out.length === MAX || e.endAt > now + AHEAD) break;
    // With the app closed you're away, so a block that waits when you're away will wait, and nothing after it is due.
    const title = e.holdAway ? e.nTitle.replace(/^(Up next: |Back to )/, "Ready when you are: ") : e.nTitle;
    out.push({ at: e.endAt, title: title.slice(0, 120), body: e.nBody.slice(0, 240), ...(quiet ? { quiet } : {}) });
    if (e.holdAway) break;
  }
  return out;
}
/** Does what the server has still cover what's coming? Ends that have passed don't count, and nor does a far end it hasn't got yet. */
export function covers(posted: End[], want: End[], now: number): boolean {
  const has = posted.filter((e) => e.at > now + 500);
  if (has.length > want.length || has.length < Math.min(want.length, 8)) return false;
  return has.every((e, i) => { const w = want[i]!; return Math.abs(e.at - w.at) < 1500 && e.title === w.title && e.body === w.body && !e.quiet === !w.quiet; });
}

export const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
/** Not extractable: even code on this page can't read it out. */
export const newKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]) as Promise<CryptoKey>;
export async function seal(key: CryptoKey, end: End): Promise<string> {
  // Filled up to a round size, so its length doesn't say much about the words.
  // Counted in bytes: most scripts take two or three a letter, and the server takes only so much.
  let cut = end, raw = new TextEncoder().encode(JSON.stringify(cut));
  while (raw.length > FULL && cut.body) { cut = { ...cut, body: Array.from(cut.body).slice(0, -8).join("") }; raw = new TextEncoder().encode(JSON.stringify(cut)); }
  const body = new Uint8Array(Math.ceil(raw.length / PAD) * PAD).fill(32); body.set(raw);
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, body));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return b64(out);
}
export async function unseal(key: CryptoKey, data: string): Promise<End> {
  const u = unb64(data);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12) }, key, u.subarray(12)))) as End;
}
/** One account, one timer: its devices all name it the same, so the one that takes over replaces what the last one
 *  asked for. Made from the account's key, which the server doesn't have, so it can't tell whose it is from this. */
export const accountTimer = async (key: string) => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`dynadoro push\n${key}`))));
