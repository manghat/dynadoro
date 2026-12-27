# 24 · Push: a phone that rings when the app is closed

A timer that stays silent in a pocket isn't a timer. When a block ends and the app is closed, the phone should ring, through Web Push.

Also read: `docs/SYNC.md`, `server/`, `api/index.mjs`, `apps/web/src/platform`, and the current Vercel docs on delayed work (Queues, Schedules, Workflows) before choosing.

You own a new `server/push.mjs`, the few lines that plug it into `server/server.mjs` and `api/index.mjs`, `tests/push.test.mjs`, and `apps/web/src/platform/push*`.

- The app sends its next few block ends (from `core.timeline()`) with a push subscription; the server sends each at its time. Pausing, +5, finishing or another device taking over replaces them. It works without an account.
- **The server still can't read anything.** Titles are encrypted by the app with a key only this device has; the service worker decrypts them. The server knows times, and says so in the privacy page.
- Plain Node, no dependencies, as the rest of `server/`: VAPID and the push encryption with `node:crypto`. In a self-hosted process a timer that survives a restart; on Vercel whatever the docs support for delays of seconds to hours, to within a few seconds.
- Additions only: every existing route and test stays as it is. Off unless its keys are set, and the app says which. Limits per address and per subscription; only send to real push services (no server-side requests to addresses a client picks); drop dead subscriptions; delete everything within a day.
- In vault and room records, `version`, `owner` and `used` stay the last fields, in that order: `peek` in `server/redis.mjs` reads them from the end (docs/SYNC.md, "What a check costs"). Every Redis command costs money, a script's inner calls included.
- One ring: if the app is open and rang, the push stays quiet, except on iPhone where every push must show something. Tapping opens the running line.
- Write down what the owner has to set up (keys, Vercel products, cost) in `server/README.md`. Don't set anything up on Vercel.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/24-web-push.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
