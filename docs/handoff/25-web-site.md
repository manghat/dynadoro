# 25 · Site: the front door

The launch page says "A timer for macOS" and treats the browser as a trial. Dynadoro is now an app on the web, on phones and on the Mac, kept in step. Make the page say so, and make people want it.

Also read: `docs/PRODUCT.md` ("Launch page", "Try it in the browser"), `site/`, `docs/SYNC.md`, and use the app.

You own `site/`.

- Open the app is the main action, everywhere. The Mac app is the other way in. On a phone, the page is about the phone, with how to install it.
- Show it working on a phone and a desktop with real captures or the real ledger, not mock-ups. Sync and encryption in plain words, with the limits (the recovery key).
- `site/demo.js` copies the parser by hand and drifts. Build the demo from `packages/core` instead, small and lazy.
- Correct what's out of date (the page still describes a bar along the bottom that no longer exists). Every claim must be true of the build in `web-next`. No prices, no invented quotes or numbers.
- Static, no trackers, nothing loaded from elsewhere, fast on a slow phone, both themes. Keep `/privacy`, `/install.sh` and existing addresses working, and the privacy page true.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/25-web-site.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
