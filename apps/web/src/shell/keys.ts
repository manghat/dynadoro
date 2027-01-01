// Every key, in one list: what the handler matches and what the shortcuts list, tooltips and palette show.
// A browser tab keeps ⌘T, ⌘N, ⇧⌘N, ⇧⌘T (and Safari ⌘1–9) for itself. Installed as an app, Chromium lets them through.
// So those have a second key that works everywhere, and the one that works here is the one we show.
export const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
const inTab = !matchMedia("(display-mode: standalone)").matches || !("chrome" in globalThis);

export type KeyId = "start" | "toggle" | "done" | "skip" | "add5" | "end" | "show" | "mini" | "planFor" | "newPlan" | "newProject" | "palette" | "find" | "findAll" | "next" | "prev" | "back" | "forward" | "side" | "focusMode" | "hideDone" | "settings" | "keys";
/** "mod+shift+KeyF": mod is ⌘ on a Mac and Ctrl elsewhere; the last part is a KeyboardEvent.code. */
const BIND: Record<KeyId, { keys: string[]; tab?: string }> = {
  start: { keys: ["mod+Enter", "mod+alt+Enter"] }, toggle: { keys: ["mod+KeyP"] }, done: { keys: ["mod+KeyD"] }, skip: { keys: ["mod+BracketRight"] },
  add5: { keys: ["mod+alt+Equal"] }, end: { keys: ["mod+alt+KeyP"] }, mini: { keys: ["mod+shift+KeyM"] },
  show: { keys: ["mod+KeyT", "mod+KeyJ"], tab: "mod+KeyJ" },
  planFor: { keys: ["mod+shift+KeyT", "mod+shift+KeyD"], tab: "mod+shift+KeyD" },
  newPlan: { keys: ["mod+KeyN", "mod+alt+KeyN"], tab: "mod+alt+KeyN" },
  newProject: { keys: ["mod+shift+KeyN", "mod+alt+shift+KeyN"], tab: "mod+alt+shift+KeyN" },
  palette: { keys: ["mod+KeyK"] }, find: { keys: ["mod+KeyF"] }, findAll: { keys: ["mod+alt+KeyF"] }, next: { keys: ["mod+KeyG"] }, prev: { keys: ["mod+shift+KeyG"] },
  back: { keys: ["mod+BracketLeft", "mod+shift+BracketLeft"] }, forward: { keys: ["mod+shift+BracketRight"] },
  side: { keys: ["mod+Backslash"] }, focusMode: { keys: ["mod+shift+KeyF"] }, hideDone: { keys: ["mod+shift+KeyH"] },
  settings: { keys: ["mod+Comma"] }, keys: { keys: ["mod+Slash"] },
};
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

const SAID: Record<string, string> = { "⌘": "cmd command", "⌥": "option alt", "⇧": "shift", "⌃": "ctrl control", "↵": "enter return", "↑": "up arrow", "↓": "down arrow" };
/** What a search of the list finds: words of what a key does or of its section, the keys as drawn (⇧⌘F, Ctrl+F), or as said (cmd shift f).
 * The Mac app has the same (findKeys in web/app.js). */
export function findKeys(list: ReturnType<typeof KEY_LIST>, q: string) {
  const words = q.toLowerCase().split(/\s+/).flatMap((w) => (/^[a-z]+(\+.)+/.test(w) ? w.split("+") : [w])).filter(Boolean); if (!words.length) return list;
  return list.map(([title, rows]): (typeof list)[number] => [title, rows.filter(([key, what]) => {
    const drawn = key.toLowerCase(), last = drawn.split(/\s+/).map((c) => c.replace(/[⌘⌥⇧⌃]/g, "").replace(/^.*\+(?=.)/, "")), said = `${title} ${what} ${[...key].map((c) => SAID[c] ?? "").join(" ")}`.toLowerCase();
    return words.every((w) => (/^[a-z0-9]$/.test(w) ? last.includes(w) || (words.length === 1 && said.split(/[^\p{L}\p{N}]+/u).some((x) => x.startsWith(w))) : drawn.includes(w) || said.includes(w)));
  })]).filter(([, rows]) => rows.length);
}

const k = (c: string) => pretty(c);
export const KEY_LIST = (): [string, [string, string][]][] => [
  ["Timer", [[keyFor("start"), "Start the line under the caret"], [keyFor("toggle"), "Pause or resume"], [keyFor("done"), "Done: check off the running step"], [keyFor("skip"), "Finish the block"], [keyFor("add5"), "Add 5 minutes"], [keyFor("end"), "End the timer"], [keyFor("show"), "Go to the running line"], [keyFor("mini"), "Mini timer"]]],
  ["Writing", [["Tab", "Indent, or “ - ” after a name"], [k("shift+Tab"), "Outdent"], [k("shift+Enter"), "A subline under the line, and back"], [isMac ? "⌥⇧↑ ↓" : "Alt+Shift+↑ ↓", "Move the line and what is under it"], [k("mod+shift+Enter"), "Check or uncheck the line"], [keyFor("planFor"), "Plan the line for Today, Tomorrow…"], [k("mod+KeyB"), "Bold"], [k("mod+KeyI"), "Italic"], [k("mod+KeyE"), "Inline code"], [k("mod+KeyK"), "Link the selected words"], [k("mod+KeyZ"), "Undo"], [k("mod+shift+KeyZ"), "Redo"]]],
  ["Outline", [[isMac ? "⌘." : "Ctrl+.", "Open the line as its own page"], [isMac ? "⇧⌘." : "Ctrl+Shift+.", "Up a level"], [isMac ? "⌥-click a bullet" : "Alt-click a bullet", "Fold or unfold"]]],
  ["Moving around", [[keyFor("palette"), "Go to a page, a line or a command"], [keyFor("newPlan"), "New plan"], [keyFor("newProject"), "New project"], [`${pageKey(1)} – ${pageKey(9)}`, "Go to a page in the sidebar"], [keyFor("back"), "Back"], [keyFor("forward"), "Forward"], [keyFor("find"), "Find on this page"], [keyFor("findAll"), "Search every page"], [keyFor("next"), "Next match"], [keyFor("prev"), "Previous match"]]],
  ["View", [[keyFor("side"), "Show or hide the sidebar"], [keyFor("focusMode"), "Focus mode"], [keyFor("hideDone"), "Hide done lines"], [keyFor("settings"), "Settings"], [keyFor("keys"), "This list"]]],
  ["Not typing", [["Space", "Pause or resume"], ["F", "Focus mode"], ["E", "Back to writing"], ["Esc", "Close what’s open, or go up a level"]]],
];
