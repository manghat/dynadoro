# 23 · Platform: keeping, syncing and ringing

Build what's under the app in `apps/web/src/platform`, `apps/web/src/state` and `packages/sync`: storage, moving in from the old app, sync, sign-in, adding a device, installing, offline, sound, notifications. Nobody praises this part; they leave when it fails. Losing someone's writing is the one unforgivable bug.

Also read: `docs/SYNC.md`, `web/sync/client.js` and `merge.js`, `tests/sync.test.mjs`, `server/server.mjs`, `server/README.md`, and the State, Sync and sound sections of `web/app.js`.

You own `apps/web/src/platform`, `apps/web/src/state`, `packages/sync`, `apps/web/vite.config.ts`, `vercel.json`, `.vercelignore`, `apps/web/e2e/platform*`.

## What it is
- **Storage**: IndexedDB, with the app's state and the sync client's state written in one transaction (if pages and "last agreed" come apart, sync can delete or double things). Saves within 150 ms of typing and on pagehide. Ask for persistent storage once there's something worth keeping. Several tabs: one owns the clock and sync (Web Locks), the rest follow (BroadcastChannel). A full disk or private mode says so and keeps working.
- **Moving in**: as in WEBAPP.md "Coming from the old web app". Test with state made by the real old app, including mid-run and signed in. Running it twice changes nothing.
- **Sync host**: what `syncHost` in `web/app.js` does, on `core`. Same cadence and same rules about who rings, local-only settings, untouched samples, and staying out of the way mid-composition or mid-drag. The `fetch`, tabs and locks around it too.
- **Accounts**: sign in with Google (redirect, and back into the installed app), recovery key, locked, sign out, delete, own server. The components for Settings → Sync and Share, in shell's tokens. Copy and warnings as shipped.
- **Add a device**: QR shown and scanned as in WEBAPP.md. No server change. The key never goes in a URL sent to a server, a log or analytics.
- **Install and offline**: manifest (maskable and monochrome icons, screenshots, shortcuts for New plan and Start today, share target that turns shared text into a page), the service worker, updates that wait for a quiet moment and never reload under someone typing or timing, install prompts (the browser's, and steps for iPhone).
- **Sound and notifications**: the shipped sounds and ambience, unlocked by the first tap; notifications from `core.timeline()`; wake lock; tab title and app badge; the rules on who rings. A block that ended while the tab slept is told truthfully, not chimed late.
- **Deploying**: `vercel.json` builds the workspace and puts the app at `site/app`; the launch page and `/api` stay as they are. Security headers, including a CSP that fits. `server/server.mjs` can serve the built app through `WEB_DIR` as it is. Prove `vercel.json`'s build command locally; don't deploy.

Core lands in two parts, the page first (`migrate` and state are in it); until then use a small fake of the contract.

## Prove it
Against a local `server/server.mjs` with a stand-in for Google, as `tests/sync.test.mjs` does: two profiles of this app, and this app with the shipped `web/`, in every direction. Offline edits on both sides. Kill the tab mid-save. Old profile to new app. No network at all.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/23-web-platform.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
