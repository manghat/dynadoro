# 20 · Core: the parser and the timer

Port the thinking of `web/app.js` to `packages/core` in TypeScript: `createCore` and `migrate`, as declared in `src/index.ts` and `src/types.ts`. Everything else is built on this, so it has to be right before it's pretty.

Also read: `docs/ARCHITECTURE.md` (State, Parser, Timer engine), `docs/OUTLINE.md`, `docs/MODES.md`, `docs/PRODUCT.md`, `tests/outline.js`.

You own `packages/core`.

## Two parts, delivered separately
1. **The page** (editor and shell are waiting on it, so do it first): migrate, parser, units, outline, roll-up, view (fold, zoom, hide done, search, tag filter), tokens, rows, `?` answers, plan schedule, links, tags, search, checks, move, drop, split, plan-for, linked steps, carryKeys, Markdown in and out. Tell `web-lead` when it's committed and passing.
2. **The timer**: start rules ("Starting where you are"), advance, pause, skip, +5, breaks, pomodoros inside plan lines, minute blocks in projects, won time, "done?", held starts, catching up after sleep, editing a page while it runs, run view, timeline, cues, celebrations.

## How
- Keep the old function names and structure inside a `createCore` closure where you can, split into files by job. Faithful first; tidy only what the tests cover.
- No DOM, no `Date.now()` (use `host.now()`), no timers, no HTML strings. `rows()` returns parts, not markup.
- `test/oracle.ts` boots the shipped app headless with a clock you set (about 160 ms). Test against it: every case in `tests/outline.js` and `tests/markdown.test.mjs`; then random pages and random runs (seeded, printed on failure, a few thousand each): same lines, same row text and classes, same roll-up, same `run` object after the same commands and clock. The `run` must match field for field: a timer started here has to carry on in the Mac app.
- State from a newer version, with fields you don't know, must come through untouched.
- Speed: a keystroke on a 340-line page (parse, rows, tokens) under 8 ms in Node. Memoise as the old one does.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/20-web-core.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
