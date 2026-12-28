# 21 · Editor: report

The page is built in `apps/web/src/editor` on CodeMirror 6, on the real core, behind the shell's `ports.ts`. `import { Ledger } from "./editor"` in `main.tsx` replaces `StandinLedger`. It now runs on core's real timer and inside the shell, where I've tested two things myself: up from a zoomed line to its heading, and the timer's question from the keyboard.

## What's built
- **Text is the truth.** The CodeMirror document is the page's text. Folds, zoom, hide done and search only cover lines (`hidden.ts`), and an edit that spans a hidden line is split to go around it, so the line keeps its text and stays hidden. What's covered is always what `core.view()` says, except the line you're on.
- **Changes from outside** come in as the smallest change that does it. The caret follows its line, undo takes back only your own typing, and nothing changes under a word being composed.
- **Answers** are drawn part by part from `core.rows()`. The countdown and band are written straight to the page four times a second, transform only.
- **Outline, keys, links, tags, code blocks, suggestions, dragging lines and numbers**, as in OUTLINE.md.
- **Phone:** key row, swipes, hold to lift, number dial, and a tray under a line with what it can do.

## Where it meets the shell
- **`onGoTo`:** "today 9:00" on a step opens that very line of the plan.
- **`onUp`:** ↑ from the top row of the first line that shows, with nothing selected.
- **`focusAsk`:** brings the asking line into view and focuses its first answer. Then Y, +, Esc, ←/→ and Enter, and the caret goes back to that line. It works on the phone's tray too.
- No "run an editor command" on the handle: agreed with web-shell that nothing needs it.

## Decisions
- **A line's length wraps as one.** Dash, number and unit ("- 45 m") stay on the same row. It's drawn that way; the text is unchanged.
- **On a touch tablet, what a running, held or asking line can do is under it,** in the same tray as on a phone. Beside the line most controls answered to about 26 to 36 by 26px, and they covered the words of a long line. Now each is at least 44px both ways.
- **On a touch tablet, tapping the count ("0/2") or "done?" opens that tray,** and a second tap closes it. The small dots were the only way to log a pomodoro there. A due line's answers used to be drawn over its count; they're in the tray now.
- **Play and the count are 44px across but 36px tall on a tablet,** the height of a row. Taller would take taps meant for the next line. The dots in the row are still 24 by 36.
- **An empty page's example** has a lead-in ("Write your day here, like:"), is in italics and has a thin rule beside it. The ink is unchanged, above 4.5:1 in both themes.
- **Our own list of text keys** (`basekeys.ts`) in place of CodeMirror's `standardKeymap`. It has the same keys, with our own one-character delete, and leaves out `@codemirror/language`.
- **Wrapped rows are closer together than lines.** Lines are 36px on a desk, as shipped, but a line's own rows are 26px apart, so a long line reads as one thing. Phone: 38px and 24px.
- **On a phone the answer takes room from the first row only.** The rest of a long line runs the full width under it.
- **The middle of the key row is the line's number:** a stepper when it has one, a "- length" key when it doesn't. Every key is there; move up and down take a short sideways scroll at 390px. The stepper's − and + are 36px wide, under the 44px we aim for.
- **The tray names one button and shows the rest as marks,** so a running line's six controls (Pause, start again, +5, done, skip, End) fit on one row. End is last, away from the thumb's usual spot. On the narrowest phones Pause is a mark too.
- **Undo keeps 500 steps.** CodeMirror's default is about 100.
- **A caret we placed isn't "where you are".** `caretLine()` is null until the person taps, clicks or types, as shipped.

## Tested
`E2E_ALL=1 tools/solo bunx playwright test editor`: 238 passed, 192 skipped (each spec runs where it applies), 3.7 minutes. 10 of the 238 only take pictures.
- **Every editor case in `tests/editor.js`**, on desktop Chromium, tablet Chromium and desktop WebKit. The two about packing a page into a link aren't the editor's and were left out.
- **Random edits against a plain model:** 3 seeds of 160 edits on each of those three, and 2 more at phone width with a line running on all five, text and caret checked after every one, then undone to the start and redone to the end.
- **Edits arriving** while typing (20 during one sentence), while composing, and around undo.
- **Phone, Chromium only:** key row against a faked `visualViewport`, every key but Question, swipes, lift, dial, scrolling that must not edit, autocorrect, dictation and IME as a test can imitate them, 44px targets in the tray and swipe buttons.
- **A running line, on the real timer** (`editor-run.spec.ts`, desktop and phone): writing on it and above it, a new length, checking it off, won time and spending it, undoing the check, a held block, all three "time's up" answers, pausing, a project step's pomodoros, focus mode. The clock is moved ahead by the test, not waited for.
- **Editing across a hidden line** (`editor-hidden.spec.ts`): typing, pasting, Backspace, Enter and composing over a selection across a line hidden by hide done, and the first four across one left out by a search. The page is watched throughout, and the line never shows.
- **The seams** (`editor-seams.spec.ts`): all three on the test page, plus the heading and the question in the real shell on a desk. Also the text keys (words, emoji, the Mac's Control keys) and the example's contrast.
- **Typing with a line's controls open** (`editor-tray.spec.ts`), all five.
- **Lengths that wrap** (`editor-wrap.spec.ts`, 390px, all five): bare numbers, typed units, sums and done lines, in plans and projects, plus the caret, typing, clicking and dragging the number.
- **A finger on a tablet** (`editor-tablet.spec.ts`, Chromium only): hit areas measured, nothing overlapping its neighbours or the words, and the count opening the tray by tap and by keyboard.
- **Screen reader:** names and the spoken answer are checked in the page, not with a real screen reader.
- **Unit tests** for `text.ts` and `hidden.ts` (11), including 20,000 random edits around hidden lines. `bun run test`, `check-types` and `lint` pass.

**Speed, 500 lines, dev build, main thread time per key:** median 11 to 13 ms, 95th percentile 14 to 18 ms, worst 29 ms. The usual key is under 16 ms; about one in twenty isn't. The test asserts the median only. I didn't split out how much is core's.

**Weight:** 124 KB gzipped JS without React and core, mostly CodeMirror; it was 131 KB before the smaller key list. With the build setting below it's 117 KB. That's still nearly half of the 250 KB first load. I added no dependencies.

Two bugs the running-line tests led to, now fixed:
- **Typing at the end of a line with its controls open under it joined the next line onto it**, in any narrow window except on Android's Chrome. CodeMirror 6.44.5 misses the line break after something placed under a line. `keepBreak` in `decorate.ts` puts it back. The random edits now also run at phone width with a line running.
- **The page could crash** when it was redrawn between a change to the text and the next measure.

Bugs the tests found earlier, also fixed: the line being typed on could sit behind the key row on an iPhone; Backspace could join onto a hidden line; indenting could leave the caret behind; colouring crashed if the text changed while the mouse was down; "up a level" pressed quickly did nothing.

## Not tested
- **The rest of the shell** with this editor: routes, Back, search, tags. `shell.spec.ts` is web-shell's.
- **Very fast Backspace on an iPhone.** Presses about 3 ms apart lost one in 1 of 10 tries with a line running; 60 ms apart, none. No finger or held key is that fast.
- **A real phone.** No real keyboard, autocorrect, swipe typing, dictation, selection handles or system menu. WebKit at iPhone size runs the running-line, tray, seam and random-edit tests; the key row and swipe tests are Chromium only.
- **Windows and Linux.** Ctrl for ⌘ is CodeMirror's `Mod`, but every run was on a Mac.
- **Buttons without a test:** "Plan for", Copy on a code block, ⌘B, ⌘I, ⌘E and ⌘K.

## A bug in core, not fixed
Changing the **name** of a plan line while it asks "time's up" drops the question: the line turns into "✓ 20m" and `core.ask()` is empty. Changing only its number keeps it. It happens in core with no editor. My guess, not proven, is that the run's log keeps the line's old key. From reading `web/app.js`, the shipped app may do the same. The test for it is in `editor-run.spec.ts`, marked `fixme`.

## For the lead
`@lezer/common` still ships although nothing uses it: it doesn't say it's free of side effects, so the bundler keeps it. In my trial build this took it out, 6.9 KB gzipped. It goes in `vite.config.ts`, which isn't mine:
`build: { rollupOptions: { treeshake: { moduleSideEffects: (id) => !/@lezer.common/.test(id) } } }`

## Open questions
- **Taller rows on a touch tablet?** Rows 44px apart, up from 36, would make play and the count a full 44 by 44. It changes how the whole page looks, so I haven't.
