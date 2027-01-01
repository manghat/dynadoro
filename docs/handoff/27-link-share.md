# Session 27: view-only links, and sharing one bullet

## The owner's ask, in their words
"Link Share
- View only version of the link
- Zoomed in view only. (if i have opened a particular bullet and shared it, then it should show that particular bullet only and not the rest)"

## Today
Share offers **Edit together** (a live link: a room ID and a key after the `#`; anyone with it can edit) and **Send a copy** (the page packed into the link). Both cover the whole page. See `docs/SYNC.md`, "A page as a link" in `docs/PRODUCT.md`, `server/`, `web/sync/`, and the sharing code in `web/app.js` and `apps/web/src`.

## What to build
1. **A view-only live link.** The person opening it sees the page and its changes as they happen, and can't change it.
2. **Sharing the bullet you've opened.** When you're zoomed into a line, Share is about that line and what's under it, for a copy and for a view-only link. Say clearly in the menu which one you're sharing: the page or this line.

Whether a single bullet can also be *edited together* is harder (two sources for the same lines). Leave it out unless it falls out naturally, and say so in the report.

## What must hold
- **View-only is enforced by the server.** Someone with a view-only link and their own client must not be able to write. Hiding the editor isn't enough. The link must not contain, or let anyone derive, what's needed to write.
- **Nothing outside the shared bullet leaves the device**: not in the link, not in the stored blob, not in breadcrumbs, the page's name, progress keys, front matter or backlinks. A key that opens the whole page must never be in a bullet's link. Test this by decrypting what's stored and searching for words from the rest of the page.
- The server still can't read anything. End-to-end encryption stays.
- **Nothing that works today breaks.** Installed Macs (2.9.4 and earlier) talk to this server, and links already sent must keep working and stay editable. Protocol changes are additions only. Both stores work: files and Redis (`server/redis.mjs`; note the field order it relies on).
- Think through: ending a view-only link while the editable one lives on, and the reverse; the shared line being renamed, moved or deleted; expiry; the owner's other devices; the owner being offline.
- Any change to the state shape needs a migration in `migrate()`.
- A viewer's screen is honest and quiet: it says it's view only, and offers a way to keep their own copy.

## Steps
Write the design first, in `docs/SYNC.md` (a section of its own): keys, what the server checks, and what an attacker holding each kind of link can do. Then tests, then code. Cover the server rules in `tests/sync.test.mjs`, including attempts to write with a view-only link. Test against a local server only, never the live one.
Build it in the web app and in `web/` (what the Mac app ships).

## How to work
- Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/OUTLINE.md`, `docs/ARCHITECTURE.md`, `docs/WEBAPP.md`, `docs/SYNC.md`, `server/README.md`. Decisions there are made; don't reopen them.
- You're in the git worktree `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/link-share` on branch `ux/link-share`, based on `main`. Never edit the main checkout or another worktree. Two other sessions run at the same time: `phone-zoom` (opening a nested bullet on a phone), `link-share` (view-only and single-bullet links), `subline` (a quiet note under an item). Keep to your own feature, keep changes to shared functions small, and don't reformat code you don't need to change.
- Commit to your branch in small commits, with the attribution trailer from your system reminder. **Don't push, merge, release or deploy.** The lead merges.
- **This overrides CLAUDE.md: don't run `./build.sh --install`.** The lead installs after merging. Plain `./build.sh` is fine.
- Never open, edit or copy the owner's pages (`~/Documents/Dynadoro`) or `~/Library/Application Support/Tempo/`. Make your own test pages.
- This Mac has 8 GB. Run anything heavy (a browser, a full build) through `tools/solo`, one worker, and close what you open. The worktree has no `node_modules`: run `bun install` first. The project's own Playwright suite in `apps/web` is fine to use; for other browsing use blood-browser. Don't start subagents.
- `packages/core` is a port of the rules in `web/app.js`, tested against it. A rule that changes, changes in both.
- Before finishing: `node --check web/app.js` if you touched it, `node --test tests/*.test.mjs`, `bun run test`, `bun run check-types`, `bun run lint`. Report failures as they are, including any that fail on `main` too.
- Finish by writing and committing `docs/handoff/27-link-share.REPORT.md`: what you built, decisions and why, existing functions you changed, what you tested, what you didn't, and open questions for the owner. Add what's now decided to `docs/PRODUCT.md` as its own section.
- If you hit a choice that's really the owner's, pick the safest reversible option, carry on, and put it at the top of the report.
