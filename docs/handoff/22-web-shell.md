# 22 · Shell: everything around the page

Build the app around the editor, in `apps/web/src/shell`, `apps/web/src/routes` and `packages/ui`: the design tokens, the layout from phone to wide screen, and every surface that isn't the page itself. This is where someone decides whether Dynadoro is worth paying for, so taste is the job. Load the `impeccable` or `frontend-design` skill if you have them, within the look WEBAPP.md sets.

Also read: `docs/PRODUCT.md` (all of it), `web/index.html`, `web/styles.css`, and in `web/app.js` the Settings, Home, search, sidebar, keys and guide sections.

You own `apps/web/src/shell`, `apps/web/src/routes`, `apps/web/src/main.tsx`, `packages/ui`, and `apps/web/e2e/shell*`.

## What it is
- **Tokens**: port `web/styles.css` `:root` and its light theme into Tailwind's theme. One source; dark, paper, and follow the system. Replace the scaffold's grey shadcn colours. Tag colours too. Tell editor (`web-editor`) when they're in.
- **Routes** as places, so Back and links work: a page, a page zoomed to a line, a tag, search, settings and its sections, shared links. Scroll and caret come back when you do.
- **Desktop and tablet**: sidebar and its rail, page header with total and Start, the run chip, View and Share menus, find on page and across pages, tag view, linked-from, guide, shortcuts list, ⌘K palette, settings (what a browser can do), toasts with undo, how a run ended, focus mode.
- **Phone**: thumb bar, run sheet, pages sheet (rings, progress, tags, search at the thumb), settings as a full page. Sheets follow the finger and can be flicked away. Safe areas, no zoom on focus, no rubber-banding chrome.
- **First visit**: a page that explains itself by being a page, ready to start. No tour, no modal. The next useful thing (install, sync, notifications) is offered once, at the moment it helps.
- **The ends of things**: finishing a step, a branch and a day should feel good (see PRODUCT.md "Wins"): small, physical, rare. Empty, offline, locked and error states designed, not leftover.
- **Mini timer** through Document Picture-in-Picture where it exists.

Settings → Sync, sign-in, add a device and install are built by `web-platform` as components; agree with them where they plug in. The timer's sounds and notifications are theirs too.

Core lands in two parts, the page first; until then use a small fake of the contract. Show the editor's component when it's merged; a plain textarea stands in till then.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/22-web-shell.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
