# Session 29: editing one bullet together

## The owner's ask, in their words
On hearing that "Edit together" covers whole pages only: "No we need the real deal. Let's deploy this much and then start a new agent to solve the remaining issues."

So: open a bullet, choose Share → **Edit together**, send the link. The other person edits that bullet and what's under it, and nothing else of the page reaches them. Changes go both ways. A menu item that shares the whole page from inside a bullet isn't this, and was turned down.

## Today
Brief 27 shipped (1 Jan 2027, live on the web): view-only links for a page or one line, and Share is about the line you have open. "Edit together" is offered only on the whole page. Read `docs/handoff/27-link-share.REPORT.md` and all of `docs/SYNC.md` first, above all "Live links", "Sharing one line", "The sharer's other devices", "When an answer is lost", "When a link ends", "When edits overlap".
Code: `web/sync/client.js` (`syncRoom`, `syncAccount`, `linkWords`, the `views` record and how it follows a line), `web/sync/merge.js`, `branchPage` in `web/app.js` and `packages/core/src/outline.ts`, `apps/web/src/platform/sync.ts`, `apps/web/src/shell/items.tsx`, `server/`.

## The hard part
The same lines then reach a device by more than one route: the page through the account, the line through its own room, and the page's own room if the whole page is shared too. Merging the same edit in on two routes is what doubled lines in 2.9. Decide, and write down, **which one source decides the words of a shared line**, and what the others carry. For whole pages the link already decides, and the account holds a copy. See whether that carries over to part of a page before inventing something else.

## What must hold
- **No line is ever doubled or lost**, whatever the order of edits, drops in the connection, lost answers, reloads, or devices being offline. This comes before everything else here.
- **Nothing outside the shared bullet leaves the device**, in the link, the stored record, the name, progress, front matter or history. Test it by decrypting what's stored and searching for words from the rest of the page. What the other person writes lands only inside that bullet.
- The server still can't read anything, and ending a link is still the owner's to do.
- Links already sent keep working. Protocol changes are additions only. Macs on 2.9.4 and earlier are signed in to the same accounts: one of them editing the page that holds a shared bullet must not double or lose lines. If some mix can't be made safe, find the safest behaviour and put it at the top of the report.
- Both stores work: files and Redis. Don't raise what an idle check costs ("What a check costs").
- The caret stays where it is when someone else's edit arrives (`apps/web/e2e/two-devices.spec.ts`), on both sides.
- A change to the state shape needs a migration in `migrate()`.

Think through, and give each a test or a line in the design:
- the shared line renamed, indented, moved within the page, moved to another page, ticked, deleted, and brought back with undo; by the owner, by the other person, and by both at once
- sublines (`//> `), folds, code blocks and blank lines at the edges of the bullet; the other person adding lines at the left edge, and emptying everything
- a bullet shared inside a bullet that's shared, and a shared bullet on a page that's shared
- a view-only and an editable link to the same bullet, each ended on its own
- the owner's other devices, and the other person having an account with several devices
- ending the link: each side keeps what it has, nothing comes back or doubles

## Steps
1. **Design first**, as a section in `docs/SYNC.md`, committed before any code: sources, keys, what each person's device stores, and the cases above.
2. **A random-edit test** in `tests/sync.test.mjs`, before the feature: several devices (owner with two, the other person with one or two), random edits inside and outside the bullet, random failures and order. At the end everyone agrees, each line written is there exactly once unless someone deleted it, and nothing outside the bullet reached the other person. Keep the seed in the failure message. Include a device running the 2.9.4 client (`git show v2.9.4:web/sync/client.js`).
3. Then the feature, in the web app and in `web/` (what the Mac ships), with browser tests of both sides.

If the random test can't be made to pass reliably, **stop and report** what fails and why. Don't ship a version that mostly works.

The menu's words say what's shared, as now ("Sharing **MVP scoping** and what's under it, not the rest of the page"). Copy is plain, warm and short, with no exclamation marks.

Also pick up what brief 27 left untested, where this work touches it: a viewer losing the connection, and sharing with a line inside a code block open.

## How to work
- Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/OUTLINE.md`, `docs/ARCHITECTURE.md`, `docs/WEBAPP.md`, `docs/SYNC.md`, `server/README.md`. Decisions there are made; don't reopen them.
- You're in the git worktree `dynadoro-wt/line-edit` on branch `ux/line-edit`, based on `main`. Never edit the main checkout. Keep to your own feature, keep changes to shared functions small, and don't reformat code you don't need to change.
- Commit to your branch in small commits, with the attribution trailer from your system reminder. **Don't push, merge, release or deploy.** The lead merges.
- **This overrides CLAUDE.md: don't run `./build.sh --install`.** The lead installs after merging. Plain `./build.sh` is fine.
- Never open, edit or copy the owner's pages (`~/Documents/Dynadoro`) or `~/Library/Application Support/Tempo/`. Make your own test pages. Test against a local server only, never the live one.
- This Mac has 8 GB. Run anything heavy (a browser, a full build) through `tools/solo`, one worker, and close what you open. Run `bun install` first. The project's own Playwright suite in `apps/web` is fine to use; for other browsing use blood-browser. Don't start subagents.
- `packages/core` is a port of the rules in `web/app.js`, tested against it. A rule that changes, changes in both.
- Before finishing: `node --check web/app.js`, `node --test tests/*.test.mjs` and again with `STORE=redis`, `bun run test`, `bun run check-types`, `bun run lint`, and the whole Playwright suite. Report failures as they are, including any that fail on `main` too.
- Finish by writing and committing `docs/handoff/29-line-edit.REPORT.md`: what you built, decisions and why, existing functions you changed, what you tested, what you didn't, and open questions for the owner. Add what's now decided to `docs/PRODUCT.md`.
- If you hit a choice that's really the owner's, pick the safest reversible option, carry on, and put it at the top of the report.
