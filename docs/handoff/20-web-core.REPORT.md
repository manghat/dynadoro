# 20 · Web core: report

`packages/core` now does everything in `src/types.ts`: pages and timer. The shipped app (`web/app.js`) is the oracle and the two agree.

## What's built
`src/index.ts` lists the parts in order; each file adds its functions to one shared context (`ctx.ts`) and can only use the parts before it. Function names are the old ones, so `web/app.js` stays readable beside it.

- **Page**: `text` `parse` `rollup` `outline` `plan` `links` `answers` `pages` `words` `rows` `view` `tokens` `markdown` `state` (migration).
- **Timer**: `clock` (reads it), `timer` (changes it), `run` (run view and timeline), `commands` (the one door in).

## Decisions, and why
- **Contract additions** (commit "Core contract", approved by the lead): "ask" has `label`/`title`; a "goto" row part; `reveal`; `marks()`; `lists()`, with `planFor` list -1 taking a step off; `CoreHost.quiet`; `suggest(…, line)`; `TimelineEntry.holdAway`; the Token comment names the shipped `hl-*`/`md-*` classes, which the editor asked for.
- **Confirming**: a command that would cut a running block short returns `{ ok: false, confirm: true, note }`. The same command within 3 seconds goes through.
- **Edits to a running plan** settle for 1.2 s as before, but on `tick()`, since core has no timers. Call it about once a second. `createCore` doesn't catch up on missed time by itself; the first `tick()` does, once the app is listening for cues.
- **`resetPlan`** clears a project's logged pomodoros (after a confirm). On a plan it clears its finished run. (The lead confirmed the second.)
- **Done lines being hidden** linger 1.8 s in core; a "tick" change says when to call `view()` again.
- Titles leave out key hints; the UI adds them where there's a keyboard.

## Different from the shipped app
- `? now` in won time, after a plan's last block, says "not running". **The shipped app throws there** and stops repainting. To see it: `A - 20`, `B - 10`, `? now`; let A run out, check B off early.
- Text comes back plain. The shipped app escapes the countdown's tooltip twice, so `&` in a title shows as `&amp;`.
- Kept as shipped though it looks like a slip: a paused project step in minutes doesn't get the row class "paused" (its controls do).
- Not ported: the Mac's idle reports letting a just-held block run after all (`presence`). `host.lastActive` is read live instead.

## Tested
- `tests/outline.js` unchanged: 98 of 98. `tests/markdown.test.mjs`'s checks, unchanged: all pass.
- Random pages, the same in both apps: lines, roll-up, rows (text, classes, titles, buttons), marks, colours, check/move/drop/edit with progress carried, Plan for, tags, backlinks, folds, zoom, hide done. 3,000 seeds by hand, 2,000 in `bun run test`.
- Random runs: 4 to 15 presses and edits each, over minutes to hours. After every one: the same `run` object, pages, streak, wins, rows, marks, sounds and timeline; the run view's main words appear on the shipped card. 4,000 seeds by hand (8 minutes), 200 in `bun run test`. `RUNS=4000` and `SEED=n` change that.
- Older states migrate as in the shipped app; a newer version's state and unknown fields survive.
- One keystroke on 340 lines (parse, rows, colours), median in Node: 2.4 to 2.8 ms for a plan, 3.7 to 4.7 ms for a project. The slowest single ones (the first few) were 11 to 27 ms. Beyond the old app's memos, core remembers each line's colours and each name it looks links up by. That came after the 4,000-seed run; the page seeds and the 200 runs were repeated after it.

## After the merge: edits that arrive by sync
Reviewed the lead's `replace()`, "local"/"tick" and `ask()` changes, and added synced edits, live-link edits, bursts, deleted pages and runs changed elsewhere to the random runs, against the shipped app's own sync entry points. Two bugs found and fixed:
- The running plan followed 1.2 s after the *first* synced edit, not the last, so a number half typed on another device could end the block. Every edit now starts the wait again, as shipped.
- Text dispatched inside `replace()` (a live link) was treated as typed here: checking off the running line acted at once, and the timer change could be reported as "local". It now waits like any synced edit and is a "tick".
- `ask()` appears exactly when the shipped app's question does, about the same line.

## A new name on a line that's asking
The shipped app drops the question when an asking line is renamed: the run's `log` and `ask` keep the line's old key. Core now moves them, in the same fields and shape. **Intended differences**, all on a line whose key changes (its name, its parent's name, or its place in the outline) while a run remembers it:
- `run.log` entries follow the line, so it keeps its time and its "time's up" or "done?", also after "later". If the log already has the new name, its entries stay put.
- `run.ask` (key and title) follows it.
- `run.more` follows it, so ten more minutes stay extra time and aren't logged as planned twice.
- After an account sync, `replace()` does the same for the run's page by comparing its old and new text. That also repairs a run from a shipped Mac that renamed the line, when the page and the run arrive together. If that Mac's run arrives later, by itself, the question is still lost.

A shipped Mac that receives the renamed page and run shows the question on the line (tested through its own sync entry point). The Mac still drops it when the renaming is done there.

The random runs now rename lines too. The copy of the shipped app they compare with has these same moves patched in (`carryAsked` in `test/oracle.ts`), so anything else that differs still fails: 4,000 seeds passed.

Seen while reading, not changed: `run.from` (a plan started part way down) and `run.won.next` (a project's next step in won time) also keep old names after a rename, as in the shipped app.

## Not tested against the shipped app
- The search and tag filters in `view()`, `find()`, what `suggest()` inserts, and `summary()` beyond the outline cases.
- Colours inside code blocks, and lines with marks inside (brackets), where the shipped spans can overlap.
- `RunView.next`, `secondary` and `toast` wording; `lastActive` and `quiet` have tests of their own only.
- A real browser, a real saved state file, or other locales and time zones.

## Open question
Should the `? now` crash be fixed in the shipped app? It's on the owner's list; `web/` is untouched. (`resetPlan` on a plan is settled, and `core.ask()` covers a "done?" about a line that's off screen.)
