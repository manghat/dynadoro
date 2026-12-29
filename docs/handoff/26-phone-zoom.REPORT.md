# 26 · Open a nested bullet on a phone: report

On a phone, a tap on any bullet now opens that line, with or without children. The chevron that folds a parent moved to the right, before the answer.

## For the owner
1. **Is the chevron in the right place?** It's now on the right on a phone. It takes 34px from a parent's first row, about three or four characters, so some parent names wrap sooner. The rows under it keep their full width. The other way would be no chevron, with folding in the tray or the swipe: more room for words, one more step to fold.
2. **Touch targets are 38px tall, not the 44px you asked for.** That's the height of a phone row, and it was so before. They're about 44px wide, except the outermost bullets, which are about 32px because the screen ends there. Reaching 44px means taller rows, as you chose for tablets, and a page about 15% longer. I left the rows alone, since the brief said not to redesign the layout.

## What was wrong
Reproduced at 390px in Chromium and WebKit, on a page four levels deep:
- **A parent had no way in by tapping.** Its fold chevron was drawn in the bullet's place, so a tap folded it. Opening it took a swipe left, or the tray under its answer. Lines without children did open by their bullet.
- **Inside an opened line, first-level lines without children had no bullet.** That's the desktop's rule for top-level lines, but a desktop also has ⌘.
- **A second bug, on the way back:** following a link into a line on another page added two steps to the history. Back from there first showed the same line again.

## What's built
- The bullet is drawn on parents too on a phone, and opens them. Folded ones have the ring, as on a desktop.
- The chevron is 44px wide, beside the answer, and the words keep clear of it. It hides while its line is swiped.
- Inside an opened line, first-level lines have bullets on a phone.
- A link into a line is one step in the history, at every size.
- The touch guide says "Tap its dot to open it."

Top-level lines of a page with nothing under them stay bare, as decided. A swipe left still opens those. Opening a folded line unfolds it, which is the shipped rule.

## Existing code I changed
- `Ledger.tsx`: `Mark`, `Gutter`, `bulleted`. `controller.ts`: `outlined` in the shot. `decorate.ts`: a parent's line gets the class `ln-kids`. `ledger.css`: the phone's `.lg-fold`.
- `shell/page.tsx`: the effect that follows a zoom into the address now ignores a zoom that's already out of date. This one runs on every size.
- `shell/guide.tsx`: one sentence.
- `e2e/editor-wrap.spec.ts`: the parent cases use a shorter sample name. The test needs at least one sample to fit on one row, and with the chevron's room a checked parent's no longer did. What it asserts is unchanged.

`packages/core`, `web/` and `mac/` are untouched.

## Tested
- **New: `e2e/phone-open.spec.ts`**, 25 pass across the Chromium and WebKit phone projects. Opening at each level, inside an opened line and from a link; the arrow, the breadcrumbs, Back and Forward; scroll restored on Back; folding; tapping the words to write; marks clear of the words at 390 and 360px. I looked at the pictures.
- **Scrolling, swiping and holding from a bullet** don't open it. Chromium only: WebKit doesn't let a test have a finger.
- **On the final code:** `editor-wrap` on all five projects (181 pass), and the phone, tray, run, model, hidden and seam specs on both phones, with the new spec (103 pass). `check-types`, `lint` and `bun run test` pass. `node --test tests/*.test.mjs`: 80 pass, 4 skipped.
- **The full editor, shell and smoke run** on all five projects was on the code before two last changes (8px less room for the chevron, and the shorter test name): 868 passed, 39 failed.
  - 20 were the `editor-wrap` cases above, caused by my change, and pass now.
  - 18 were on desktop WebKit, mostly clicks that timed out. All 18 pass when run again, on my code and on the code before it. I don't know why they failed in the long run.
  - 1 was the typing speed test on desktop, which passes when run again.
- `bun run test` failed once (two push tests and a speed test) while a browser suite ran beside it. It has passed each time since.

## Not tested
- **A real phone.** The iPhone's edge swipe back was tested only as the browser's Back, which is what it triggers. The gesture itself and its animation weren't.
- The full run wasn't repeated after those last two changes, so the shell specs haven't run on the final CSS.
- The old web app in `web/`. The brief said to fix `apps/web`.
- `./build.sh` and a production build of the web app.
