# 21 · Editor: report

The page is built in `apps/web/src/editor` on CodeMirror 6, on the real core, behind the shell's `ports.ts`. `import { Ledger } from "./editor"` in `main.tsx` replaces `StandinLedger`. Two things are still to prove: it hasn't run inside the shell, and a running line has only been seen with a pretend timer.

## What's built
- **Text is the truth.** The CodeMirror document is the page's text. Folds, zoom, hide done and search only cover lines (`hidden.ts`), and edits are rewritten so they can't touch a hidden line. What's covered is always what `core.view()` says, except the line you're on.
- **Changes from outside** come in as the smallest change that does it. The caret follows its line, undo takes back only your own typing, and nothing changes under a word being composed.
- **Answers** are drawn part by part from `core.rows()`. The countdown and band are written straight to the page four times a second, transform only.
- **Outline, keys, links, tags, code blocks, suggestions, dragging lines and numbers**, as in OUTLINE.md.
- **Phone:** key row, swipes, hold to lift, number dial, and a tray under a line with what it can do.

## Decisions
- **Wrapped rows are closer together than lines.** Lines are 36px on a desk, as shipped, but a line's own rows are 26px apart, so a long line reads as one thing. Phone: 38px and 24px.
- **On a phone the answer takes room from the first row only.** The rest of a long line runs the full width under it.
- **The middle of the key row is the line's number:** a stepper when it has one, a "- length" key when it doesn't. Every key is there; move up and down take a short sideways scroll at 390px. The stepper's − and + are 36px wide, under the 44px we aim for.
- **The tray names one button and shows the rest as marks,** so a running line's controls fit on one row.
- **Undo keeps 500 steps.** CodeMirror's default is about 100.
- **A caret we placed isn't "where you are".** `caretLine()` is null until the person taps, clicks or types, as shipped.

## Tested
`E2E_ALL=1 tools/solo bunx playwright test editor`: 238 passed, 192 skipped (each spec runs where it applies), 3.7 minutes. 10 of the 238 only take pictures.
- **Every editor case in `tests/editor.js`**, on desktop Chromium, tablet Chromium and desktop WebKit. The two about packing a page into a link aren't the editor's and were left out.
- **Random edits against a plain model:** 3 seeds of 160 edits on each of those three, text and caret checked after every one, then undone to the start and redone to the end.
- **Edits arriving** while typing (20 during one sentence), while composing, and around undo.
- **Phone, Chromium only:** key row against a faked `visualViewport`, every key but Question, swipes, lift, dial, scrolling that must not edit, autocorrect, dictation and IME as a test can imitate them, 44px targets in the tray and swipe buttons.
- **Screen reader:** names and the spoken answer are checked in the page, not with a real screen reader.
- **Unit tests** for `text.ts` (9). `bun run test`, `check-types` and `lint` pass.

**Speed, 500 lines, dev build, main thread time per key:** median 11 to 13 ms, 95th percentile 14 to 18 ms, worst 29 ms. The usual key is under 16 ms; about one in twenty isn't. The test asserts the median only. I didn't split out how much is core's.

**Weight:** 131 KB gzipped JS without React, core and icons, nearly all CodeMirror. That's over half of the 250 KB first load. I added no dependencies.

Bugs the tests found, now fixed: the line being typed on could sit behind the key row on an iPhone; Backspace could join onto a hidden line; indenting could leave the caret behind; colouring crashed if the text changed while the mouse was down; "up a level" pressed quickly did nothing.

## Not tested
- **The real timer.** `run()` is null in the core I have, so running lines used a pretend run in the test page. Not covered: starting, pausing, "done?", focus mode, and the band moving.
- **Inside the shell**, with its routes and Back.
- **A real phone.** No real keyboard, autocorrect, swipe typing, dictation, selection handles or system menu. On WebKit's iPhone size I only took pictures.
- **Windows and Linux.** Ctrl for ⌘ is CodeMirror's `Mod`, but every run was on a Mac.
- **Buttons without a test:** "Plan for", the "today 9:00" link, Copy on a code block, ⌘B, ⌘I, ⌘E and ⌘K.

## Open questions
For web-shell (sent, no answer yet):
1. "today 9:00" on a step should open that plan's line. I can only send "Page › Step" text, which can pick the wrong one when names repeat. `onGoTo(docId, line)` would fix it.
2. ⌘T should focus the "done?" buttons, which needs a handle method such as `focusAsk()`.
3. The zoomed heading could be edited in the shipped app. The shell's can't.
4. The brief asks for "run an editor command" on the handle. `ports.ts` has none and nothing uses it, so it's left out.

For web-lead:
5. `bun install` after the last merge takes four packages out of `bun.lock` that `packages/ui` no longer lists. It isn't mine, so I left it uncommitted.
6. Core's timer is on `wn-core` (`f3ed97e`). Once it's in `web-next` I'll merge it, drop the pretend run and test the running line.
