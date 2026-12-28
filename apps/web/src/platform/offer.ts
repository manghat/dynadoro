// Which quiet offer to make now, if any. This is the only place that decides: an offer whose moment hasn't come is
// passed over, so it can't hide one whose moment is now.
import type { Offer } from "@/shell/ports";

export interface Moment {
  /** The timer: going, stopped part way or finished, or none. */
  run: "running" | "waiting" | null;
  /** A new version is ready, and nobody said "Not now" on this visit. */ update: boolean;
  /** Said no to, or done. */ asked: Partial<Record<Offer["id"], unknown>>;
  /** Notifications can be turned on, or could be from the Home Screen. */ canNotify: boolean;
  /** The browser can install it, and there's a page of their own to keep. */ canInstall: boolean;
  /** A server is there, nobody is signed in, and the oldest page of their own is more than a day old. */ canSync: boolean;
  /** A page was edited a while after it was made: there's something to lose. */ wrote: boolean;
}
/** An update when no timer is there; hearing the end and keeping the app once something runs; syncing when no timer is there. */
export function pickOffer(m: Moment): Offer["id"] | null {
  if (m.run === "running") return m.canNotify && !m.asked.notify ? "notify" : m.canInstall && !m.asked.install ? "install" : null;
  if (m.run) return null;
  return m.update ? "update" : m.canSync && m.wrote && !m.asked.sync ? "sync" : null;
}
