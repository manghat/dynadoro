# 28 · Subline: report

⇧↵ on a line opens a quiet note under it, and ⇧↵ again goes back. It works in the main window, the menu bar panel and the web app, with a key on the phone's key row. It's on `ux/subline`: not pushed, merged, installed or deployed.

## How it's written
A subline is `//> text`, indented, directly under its item or another of its sublines. The mark is never drawn.

```
- [ ] Copy - 20
  //> call Sam first
```

- **Ordinary Markdown.** In the file it has no bullet, so it's the list item's continuation line and other apps show it as part of the item. They do show the `//>`.
- **Why not a plain continuation line.** That already means something: `  buy milk` under an item is a child note, and `  buy milk - 20` is a step. Existing pages would have changed. A `//` line is already a comment: never a step, no answer.
- **Existing pages.** Only an indented `//> ` right under a line reads differently now, as that line's subline. At the left edge, after a blank line, in code, or without the space, it's the comment it was and looks the same.
- **An older version** shows `//> call Sam first` as an indented comment under the item. The item gets a bullet and can be folded; it's still the same step. When it saves, it writes `- //> …`, which reads back the same. 6,000 random pages went new → 2.9.4 → new without a change.
- In an older version the line has no special keys: Enter or a move treats it as any indented line, so someone could separate it from its item there. It then becomes a comment; the words stay.

## Decided by the owner (29 Dec 2026)
1. **Enter in a subline opens the next line of the page**, not another line of the subline. ⇧↵ is the way in. (The first build stayed in the subline, as Dynalist does.)
2. **A folded item keeps its subline on show.**

So a subline wraps, but typing makes only one per item. Several still work: pasting lines into one makes a subline of each.

## Keys
| | |
|---|---|
| ⇧↵ on an item | To the end of its subline, made if there's none. It was the same as Enter before, and still is on a blank line and in code, so nothing else is lost |
| ⇧↵ in a subline | To the end of the item, or to the heading when the item is the open page |
| ⇧↵ in the heading | To the open item's subline |
| Enter in a subline | The next line of the page, from anywhere in it, in one undo step. Its words aren't split; an empty one goes |
| Enter at the end of an item | The new line goes after its sublines |
| Backspace, Delete | Remove an empty subline. At the edge between an item and a subline they never join the two |
| Tab, ⇧Tab, ⌥⇧↑↓, ⌘⇧↵, ⌘., Plan for | From a subline, act on its item |

Splitting an item in the middle leaves the subline with the second half, as children already do.

## Existing functions changed
- **`web/app.js` and its port in `packages/core`:** `parseLines` (new type `sub`, inside the item's `end` but not in `kids`), `toggleChecks`, `moveBlock`, `dragBlocks`, `dropDepths`, `dropBlock`, `mdWriteLine`, `linkable`, search (`findHits`, hit ranges), hide done, `projectView`, `unhide` (`reveal` in core), `planFor`, `lists`, `splitTask`, `lineMarks`, the colouring of a line.
- **`web/app.js` editor:** `leadAt`, `paint`, `layoutAnswers`, `indentOp`, `moveOp`, `tabKey`, `enterKey`, `backspaceKey`, `deleteKey`, `pasteText`, `record`, `openLine`, `forKey`, the heading's keys, grips.
- **`apps/web`:** `textStart` now takes the editor state, `backspace` and `del` take the controller. Also `enter`, `indent`, `tab`, `move`, `check`, `zoomIn`, `toggleFold`, paste, `lineColours`, `lift`, touch and hover (a subline stands for its item), `Gutter`, `Guides`. `phone-zoom` touched some of the same files; it's already merged into this branch.
- **Fixed on the way:** in the web app, the copy that follows the pointer in a drag broke any line with a `[[link]]` over several rows.
- `tests/editor.html` takes `?only=keys` or `?only=arrivals`. With the new cases, blood-browser stops the whole page with "Frame handle limit".

## Tested
| | |
|---|---|
| Pages without sublines, new code against the unchanged app | 16 of 16 comparison tests, 500 random pages each |
| Port against `web/app.js`, sublines on random pages | in `bun run test` |
| `node --test tests/*.test.mjs` | 86: 81 pass, 5 skipped |
| `bun run test` | core 57, web 106, sync 107, all pass |
| `check-types`, `lint`, `node --check` | clean |
| `tests/editor.html` | keys 103 of 103; arrivals 38 of 46 |
| `tests/outline.html` | 100 of 100, before the Enter change |
| Playwright, `apps/web`: sublines, keys, hidden marks, seams, phone | 180 passed, 146 skipped (each case is for a desk or a phone) |
| Playwright, `apps/web`, everything | 401 passed, 1 failed (below), 244 skipped. Run before the Enter change and the merge of `main`, not since |
| Plain `./build.sh` | builds, with this `web/app.js` in it. Not launched or installed |

**The one Playwright failure is a speed limit**, "a key costs less than a frame on a page of 500 lines": 22 ms against 16, on a busy Mac. Run by turns with the original code, three times each, the original also failed once. Medians for a plan: 20.8, 15.2, 11.9 ms before; 18.4, 11.8, 11.8 ms now. Sublines don't slow typing.

**The 8 arrivals failures aren't from this work.** The unchanged app fails the same 8 in blood-browser: the browser's selection text has no line breaks where the test expects them.

I looked at pictures of the main window and panel (dark), and of the web app on a desk and a phone (dark and light), with wrapped sublines, a running line and a drag.

## Not tested
- The built Mac app itself. The page it shows was tested in a browser; WebKit was not.
- A real phone and its keyboard. The key row was tested in Chromium's phone mode.
- Dragging in the Mac app by hand. Its move and drop rules are tested; the web app's drag was done with a real pointer.
- Two devices syncing live. The merge of a changed item with its changed subline is tested.
- VoiceOver, and typing with an input method inside a subline.
