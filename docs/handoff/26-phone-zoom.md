# Session 26: open a nested bullet on a phone

## The owner's ask, in their words
"on the mobile, we are unable to zoom into one bullet which is nested. #fix"

## What's known (from reading the code, not from running it)
- The report may come from the old web app or the new one in `apps/web`, which was merged recently. Fix it in `apps/web`.
- In `apps/web/src/editor/Ledger.tsx` the bullet button is drawn only when `!(phone && kids)`, so on a phone a parent line has no bullet to tap. Opening seems to be reachable only through the swipe-left actions (*Open*). That may be the whole problem, or there may be a real failure too.

## What to do
1. Reproduce at phone size with touch: a page nested 4 levels deep, opening a parent, a leaf, and a line inside an already opened one; from the page and from a link. Write down what happens before you change anything. Find the cause, not just a symptom.
2. Make opening a nested line obvious and reliable by touch. On a desktop a click on the bullet opens the line; a phone should have an equally direct way, for lines with and without children. Folding must stay reachable, touch targets are 44px, and it mustn't fight scrolling, swipes, long-press to lift, or putting the caret in the text.
3. Check the way back: breadcrumbs, Back, and the browser's own back gesture.
4. Cover it with tests in `apps/web/e2e`, in Chromium and WebKit phone projects. Look at your own screenshots.

Keep it a focused fix. Don't redesign the phone's layout.

## How to work
- Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/OUTLINE.md`, `docs/ARCHITECTURE.md`, `docs/WEBAPP.md`. Decisions there are made; don't reopen them.
- You're in the git worktree `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/phone-zoom` on branch `ux/phone-zoom`, based on `main`. Never edit the main checkout or another worktree. Two other sessions run at the same time: `phone-zoom` (opening a nested bullet on a phone), `link-share` (view-only and single-bullet links), `subline` (a quiet note under an item). Keep to your own feature, keep changes to shared functions small, and don't reformat code you don't need to change.
- Commit to your branch in small commits, with the attribution trailer from your system reminder. **Don't push, merge, release or deploy.** The lead merges.
- **This overrides CLAUDE.md: don't run `./build.sh --install`.** The lead installs after merging. Plain `./build.sh` is fine.
- Never open, edit or copy the owner's pages (`~/Documents/Dynadoro`) or `~/Library/Application Support/Tempo/`. Make your own test pages.
- This Mac has 8 GB. Run anything heavy (a browser, a full build) through `tools/solo`, one worker, and close what you open. The worktree has no `node_modules`: run `bun install` first. The project's own Playwright suite in `apps/web` is fine to use; for other browsing use blood-browser. Don't start subagents.
- `packages/core` is a port of the rules in `web/app.js`, tested against it. A rule that changes, changes in both.
- Before finishing: `node --check web/app.js` if you touched it, `node --test tests/*.test.mjs`, `bun run test`, `bun run check-types`, `bun run lint`. Report failures as they are, including any that fail on `main` too.
- Finish by writing and committing `docs/handoff/26-phone-zoom.REPORT.md`: what you built, decisions and why, existing functions you changed, what you tested, what you didn't, and open questions for the owner. Add what's now decided to `docs/PRODUCT.md` as its own section.
- If you hit a choice that's really the owner's, pick the safest reversible option, carry on, and put it at the top of the report.
