# Session 28: a subline, like Dynalist's notes

## The owner's ask, in their words
"Dynalist like subline". Confirmed on 29 Dec 2026: a Dynalist-style note attached to an item, made with ⇧Enter.

## What it is
In Dynalist, ⇧Enter on an item opens a note under it: smaller, quieter text with no bullet of its own, which belongs to the item and travels with it. In Dynadoro, detail under a task is currently an indented line, which looks like and acts as a line of its own.

## What to decide first
The text is the source of truth and pages are plain Markdown files, so **how a subline is written in the file** is the main decision. Write it up briefly at the top of your report before building. It should:
- be ordinary Markdown that other apps show sensibly (a list item's continuation line, indented with no `- `, is the obvious candidate; check how today's reader and writer treat such lines, in files from outside too);
- leave every existing page meaning exactly what it means now. No page's text or meaning may change by being opened;
- survive a round trip through the file, sync, and an older version of the app that doesn't know about sublines. Say exactly what an older version shows and whether it damages anything.

## How it should behave
- ⇧Enter on an item goes to its subline, making one if needed; ⇧Enter or Enter in the subline: choose what feels right next to Dynalist, and say why. Check what ⇧Enter does today and that nothing useful is lost. Backspace in an empty subline removes it.
- A subline can wrap and have several lines. It has no bullet, no answer on the right, never counts as a task (even with `- 20` in it) and never as a child: an item with only a subline is still a step, not a parent.
- It travels with its item: move, drag, indent, fold, hide done, copy, search, zoom (under the heading), focus mode, "Plan for", sharing. Links and tags work in it.
- It works in the main window, the menu bar panel and the web app. On a phone there's no ⇧Enter: give it a way in the key row.
- Undo is one step per action. Add ⇧Enter to `KEYS`, and a line to the `?` guide.

Cover it in `tests/editor.js`, `tests/markdown.test.mjs`, and the core tests (which compare the port with `web/app.js`). Include random pages: a page with no sublines must give identical results before and after your change.

## How to work
- Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/OUTLINE.md`, `docs/ARCHITECTURE.md`, `docs/WEBAPP.md`, `docs/MODES.md`, `tests/editor.js`. Decisions there are made; don't reopen them.
- You're in the git worktree `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/subline` on branch `ux/subline`, based on `main`. Never edit the main checkout or another worktree. Two other sessions run at the same time: `phone-zoom` (opening a nested bullet on a phone), `link-share` (view-only and single-bullet links), `subline` (a quiet note under an item). Keep to your own feature, keep changes to shared functions small, and don't reformat code you don't need to change.
- Commit to your branch in small commits, with the attribution trailer from your system reminder. **Don't push, merge, release or deploy.** The lead merges.
- **This overrides CLAUDE.md: don't run `./build.sh --install`.** The lead installs after merging. Plain `./build.sh` is fine.
- Never open, edit or copy the owner's pages (`~/Documents/Dynadoro`) or `~/Library/Application Support/Tempo/`. Make your own test pages.
- This Mac has 8 GB. Run anything heavy (a browser, a full build) through `tools/solo`, one worker, and close what you open. The worktree has no `node_modules`: run `bun install` first. The project's own Playwright suite in `apps/web` is fine to use; for other browsing use blood-browser. Don't start subagents.
- `packages/core` is a port of the rules in `web/app.js`, tested against it. A rule that changes, changes in both.
- Before finishing: `node --check web/app.js` if you touched it, `node --test tests/*.test.mjs`, `bun run test`, `bun run check-types`, `bun run lint`. Report failures as they are, including any that fail on `main` too.
- Finish by writing and committing `docs/handoff/28-subline.REPORT.md`: what you built, decisions and why, existing functions you changed, what you tested, what you didn't, and open questions for the owner. Add what's now decided to `docs/PRODUCT.md` as its own section.
- If you hit a choice that's really the owner's, pick the safest reversible option, carry on, and put it at the top of the report.
