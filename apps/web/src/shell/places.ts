import type { Core } from "@dynadoro/core";
import type { SettingsSection } from "./ports";

/** What's in front of you. Places live in the hash (`#/p/…`), so nothing you wrote is ever in a request. */
export type Place =
  | { k: "page"; id: string; at?: string; tag?: string }
  | { k: "tag"; tag: string }
  | { k: "search"; q: string }
  | { k: "settings"; section?: SettingsSection }
  /** Which days your work fits. */
  | { k: "ahead" }
  /** Someone else's page, through a view-only link. */
  | { k: "view"; code: string }
  | { k: "other" };

const text = (v: unknown) => (v == null || v === "" ? undefined : String(v));
/** A mistyped address is still an address: what can't be decoded is taken as it is. */
const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export function placeOf(pathname: string, search: Record<string, unknown>): Place {
  const [, a, ...rest] = pathname.split("/"), b = rest.map(plain).join("/");
  if (a === "p" && b) return { k: "page", id: b, at: text(search.at), tag: text(search.tag) };
  if (a === "tag" && b) return { k: "tag", tag: b };
  if (a === "view" && b) return { k: "view", code: b };
  if (a === "search") return { k: "search", q: text(search.q) ?? "" };
  if (a === "ahead") return { k: "ahead" };
  if (a === "settings") return { k: "settings", section: text(b) as SettingsSection | undefined };
  return { k: "other" };
}
export const pageName = (d: { name: string; kind: string }) => d.name || (d.kind === "plan" ? "Untitled plan" : "Untitled project");

/** What a place is called, for "Back to …". */
export function placeName(core: Core, p: Place): string {
  if (p.k === "settings") return "Settings";
  if (p.k === "ahead") return "Ahead";
  if (p.k === "tag") return `#${p.tag}`;
  if (p.k === "search") return "search";
  if (p.k === "view") return "the page you were sent";
  if (p.k !== "page") return "";
  const d = core.doc(p.id); if (!d) return "";
  const l = p.at ? core.lines(d).find((x) => x.type !== "blank" && x.key === p.at) : null;
  return `${pageName(d)}${l ? ` › ${l.title}` : ""}${p.tag ? `, #${p.tag}` : ""}`;
}
