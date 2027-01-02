// The shortcuts as a list to read and search (keys-dialog.tsx). Apart from keys.ts, so a first load doesn’t carry it.
import { isMac, keyFor, pageKey, pretty } from "./keys";

const SAID: Record<string, string> = { "⌘": "cmd command", "⌥": "option alt", "⇧": "shift", "⌃": "ctrl control", "↵": "enter return", "↑": "up arrow", "↓": "down arrow", "→": "right arrow", "←": "left arrow", "⌫": "delete backspace" };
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
  ["Writing", [["Tab", "Indent, or “ - ” after a name"], [k("shift+Tab"), "Outdent"], [k("shift+Enter"), "A subline under the line, and back"], [isMac ? "⌥⇧↑ ↓" : "Alt+Shift+↑ ↓", "Move the line and what is under it"], [k("mod+shift+Enter"), "Check or uncheck the line"], [keyFor("planFor"), "Put the line on Today, Someday or another day"], ["!", "A date: !fri, !by 20 jan, !every mon. With lines selected, for all of them"], [k("mod+KeyB"), "Bold"], [k("mod+KeyI"), "Italic"], [k("mod+KeyE"), "Inline code"], [k("mod+KeyK"), "Link the selected words"], [k("mod+KeyZ"), "Undo"], [k("mod+shift+KeyZ"), "Redo"]]],
  ["Outline", [[isMac ? "⌘." : "Ctrl+.", "Open the line as its own page"], [isMac ? "⇧⌘." : "Ctrl+Shift+.", "Up a level"], [isMac ? "⌥⌘." : "Ctrl+Alt+.", "Fold or unfold the line"], [isMac ? "⌥-click a bullet" : "Alt-click a bullet", "Fold or unfold"], ["Right-click a bullet", "Everything you can do with its line"]]],
  ["Moving around", [[keyFor("palette"), "Go to a page, a line or a command"], [keyFor("newPlan"), "New plan, for something that isn’t a day"], [keyFor("newProject"), "New project"], [`${pageKey(1)} – ${pageKey(9)}`, "Go to a plan or a pinned page"], [keyFor("back"), "Back"], [keyFor("forward"), "Forward"], [keyFor("find"), "Find on this page"], [keyFor("findAll"), "Search every page"], [keyFor("next"), "Next match"], [keyFor("prev"), "Previous match"]]],
  ["In the sidebar", [[keyFor("jump"), "Jump to a page or folder, or make one"], ["↑ ↓", "Move between pages"], ["→ ←", "Unfold or fold"], ["↵", "Open"], ["F2", "Rename"], [isMac ? "⌫" : "Delete", "Delete"], [k("mod+KeyZ"), "Undo a move, a new name or a delete"], [isMac ? "⌥⇧↑ ↓" : "Alt+Shift+↑ ↓", "Move a page or folder"], [isMac ? "⌥⇧→ ←" : "Alt+Shift+→ ←", "Into the folder above, or out"], [isMac ? "⇧-click, ⌘-click" : "Shift-click, Ctrl-click", "Choose several"], [isMac ? "⌘." : "Ctrl+.", "Show only this folder"], [isMac ? "⇧⌘." : "Ctrl+Shift+.", "Back up a level"]]],
  ["View", [[keyFor("side"), "Show or hide the sidebar"], [keyFor("map"), "The map: every project at once"], [keyFor("ahead"), "Ahead: which days your work fits"], [keyFor("focusMode"), "Focus mode"], [keyFor("hideDone"), "Hide done lines"], [keyFor("settings"), "Settings"], [keyFor("keys"), "This list"]]],
  ["On the map", [["1  2  3", "Put the project’s next step on your first, second or third list"], ["→ ←", "Show or hide its steps"], ["↵", "Open the page"], [k("mod+KeyZ"), "Undo"], ["Esc", "Back to the page"]]],
  ["In Ahead", [["1  2  3", "Days, Week, Runway"], ["← →", "Move a step or a deadline by a day"], ["↑ ↓", "The next step"], ["!", "Pick a date"], ["S", "First day with room"], [isMac ? "⌫" : "Delete", "No date"], ["↵", "Open its line"], ["T", "Back to today"], [k("mod+KeyZ"), "Undo"]]],
  ["Not typing", [["Space", "Pause or resume"], ["F", "Focus mode"], ["E", "Back to writing"], ["Esc", "Close what’s open, or go up a level"]]],
];
