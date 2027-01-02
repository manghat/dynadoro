// Every key, in one list: what the handler matches and what the shortcuts list, tooltips and palette show.
// A browser tab keeps ⌘T, ⌘N, ⇧⌘N, ⇧⌘T (and Safari ⌘1–9) for itself. Installed as an app, Chromium lets them through.
// So those have a second key that works everywhere, and the one that works here is the one we show.
export const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
/** In the Mac app every key gets through, and ⌘J is what its menu says it is. */
const inApp = !!(globalThis as { webkit?: { messageHandlers?: { tempo?: unknown } } }).webkit?.messageHandlers?.tempo;
const inTab = !inApp && (!matchMedia("(display-mode: standalone)").matches || !("chrome" in globalThis));

export type KeyId = "start" | "toggle" | "done" | "skip" | "add5" | "end" | "show" | "mini" | "planFor" | "newPlan" | "newProject" | "palette" | "jump" | "find" | "findAll" | "next" | "prev" | "back" | "forward" | "side" | "map" | "ahead" | "focusMode" | "hideDone" | "settings" | "keys";
/** "mod+shift+KeyF": mod is ⌘ on a Mac and Ctrl elsewhere; the last part is a KeyboardEvent.code. */
const BIND: Record<KeyId, { keys: string[]; tab?: string }> = {
  start: { keys: ["mod+Enter", "mod+alt+Enter"] }, toggle: { keys: ["mod+KeyP"] }, done: { keys: ["mod+KeyD"] }, skip: { keys: ["mod+BracketRight"] },
  add5: { keys: ["mod+alt+Equal"] }, end: { keys: ["mod+alt+KeyP"] }, mini: { keys: ["mod+shift+KeyM"] },
  show: { keys: ["mod+KeyT", "mod+KeyJ"], tab: "mod+KeyJ" },
  planFor: { keys: ["mod+shift+KeyT", "mod+shift+KeyD"], tab: "mod+shift+KeyD" },
  newPlan: { keys: ["mod+KeyN", "mod+alt+KeyN"], tab: "mod+alt+KeyN" },
  newProject: { keys: ["mod+shift+KeyN", "mod+alt+shift+KeyN"], tab: "mod+alt+shift+KeyN" },
  palette: { keys: ["mod+KeyK"] }, jump: { keys: ["mod+shift+KeyK"] }, find: { keys: ["mod+KeyF"] }, findAll: { keys: ["mod+alt+KeyF"] }, next: { keys: ["mod+KeyG"] }, prev: { keys: ["mod+shift+KeyG"] },
  back: { keys: ["mod+BracketLeft", "mod+shift+BracketLeft"] }, forward: { keys: ["mod+shift+BracketRight"] },
  side: { keys: ["mod+Backslash"] }, map: { keys: ["mod+shift+Backslash"] }, ahead: { keys: ["mod+shift+KeyA"] }, focusMode: { keys: ["mod+shift+KeyF"] }, hideDone: { keys: ["mod+shift+KeyH"] },
  settings: { keys: ["mod+Comma"] }, keys: { keys: ["mod+Slash"] },
};
if (inApp) { BIND.show.keys = ["mod+KeyT"]; BIND.jump.keys = ["mod+KeyJ", "mod+shift+KeyK"]; }
const NAMES: Record<string, string> = { Enter: "↵", BracketRight: "]", BracketLeft: "[", Equal: "=", Backslash: "\\", Comma: ",", Slash: "/" };
export function pretty(combo: string, mac = isMac) {
  const parts = combo.split("+"), code = parts.pop()!, has = (m: string) => parts.includes(m), key = NAMES[code] ?? code.replace(/^(Key|Digit)/, "");
  return mac ? `${has("ctrl") ? "⌃" : ""}${has("alt") ? "⌥" : ""}${has("shift") ? "⇧" : ""}${has("mod") ? "⌘" : ""}${key}`
    : [has("mod") || has("ctrl") ? "Ctrl" : "", has("alt") ? "Alt" : "", has("shift") ? "Shift" : "", key === "↵" ? "Enter" : key].filter(Boolean).join("+");
}
export const keyFor = (id: KeyId) => pretty((inTab && BIND[id].tab) || BIND[id].keys[0]!);
type Press = Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
export function matches(combo: string, e: Press, mac = isMac) {
  const parts = combo.split("+"), code = parts.pop()!, mod = mac ? e.metaKey : e.ctrlKey, other = mac ? e.ctrlKey : e.metaKey;
  return e.code === code && mod === parts.includes("mod") && other === parts.includes("ctrl") && e.altKey === parts.includes("alt") && e.shiftKey === parts.includes("shift");
}
export const keyOf = (e: Press, mac = isMac) => (Object.keys(BIND) as KeyId[]).find((id) => BIND[id].keys.some((k) => matches(k, e, mac))) ?? null;
/** ⌘1–9 where the browser allows it, ⌃1–9 (Alt elsewhere) always. */
export function pageNumber(e: Press, mac = isMac) {
  const n = /^Digit([1-9])$/.exec(e.code)?.[1]; if (!n || e.shiftKey) return null;
  const mod = mac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && !e.metaKey && !e.altKey;
  const alt = mac ? e.ctrlKey && !e.metaKey && !e.altKey : e.altKey && !e.ctrlKey && !e.metaKey;
  return mod || alt ? +n : null;
}
export const pageKey = (n: number) => (inTab ? (isMac ? `⌃${n}` : `Alt+${n}`) : isMac ? `⌘${n}` : `Ctrl+${n}`);
