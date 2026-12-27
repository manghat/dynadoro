# 21 · Editor: the page you write on

Build the page in `apps/web/src/editor` on CodeMirror 6: a React component, `<Ledger core doc />`, with an imperative handle (focus a line, reveal and flash a line, run an editor command, current caret line). It's the product. It has to feel better than the one it replaces, above all on a phone.

Also read: `docs/PRODUCT.md`, `docs/OUTLINE.md` (Interactions), `docs/ARCHITECTURE.md` (Rendering), `tests/editor.js`, and the ledger in `web/app.js` (`makeLedger`) and `web/styles.css` for how it looks and behaves.

You own `apps/web/src/editor` and its e2e tests in `apps/web/e2e/editor*`.

## What it does
- **Text is the truth.** The CodeMirror document is the page's text. Folds, zoom, hide done and search hide lines with decorations, so hidden text can never be lost by typing. Edits go out as `{ do: "text" }` or a structural command; changes from outside (sync, buttons) come in as minimal changes, so the caret stays on its line (`Merge.followLine`) and undo stays sensible. While someone is composing, nothing is changed underneath them.
- **Each line answers on the right**, from `core.rows(doc)`: a part-by-part renderer for `RowPart`. Bands fill behind the running line from `core.clock()` using transform only, four times a second, without re-rendering the page.
- **Outline**: bullets, guides, fold chevrons, wrapped lines hanging at their indent, drag to move with the depth line, the block caret, code blocks, links, tags and their colours, hidden Markdown marks, `#` and `[[` suggestions, drag a number to change it.
- **Keys** as in OUTLINE.md and `KEYS` in `web/app.js`. On Windows and Linux, Ctrl for ⌘.
- **Phone**, as in WEBAPP.md "Phone": the key row (sits exactly on the keyboard: `visualViewport`, tested with a faked viewport), swipes, long-press to lift, number dial, touch-sized dots and controls, the run's controls without hover, start times under durations, long `?` answers on their own line. Autocorrect, swipe typing, dictation and IME must work; keep native selection handles and the system menu. Scrolling must never start an edit.
- **Reach**: a screen reader hears a line and then its answer.

Core lands in two parts, the page first. Until then write against the contract with a small fake in your tests; switch the moment the lead merges it.

## Prove it
Playwright: every case in `tests/editor.js`; random typing, indenting, folding and undoing with the text compared to a plain model; an edit arriving while you type; 500-line pages staying under 16 ms a keystroke in the browser.

## How we work
- Read first: `CLAUDE.md`, `docs/WEBAPP.md`, `packages/core/src/types.ts`, then the docs named below. Decisions in the docs are made; don't reopen them.
- You're in your own worktree and branch. Stay inside the folders this brief gives you; if you need something elsewhere, ask the lead (`SendMessage` to `web-lead`). Never edit `web/`, `mac/` or the main checkout.
- Commit small and often. Merge `web-next` into your branch when the lead says it moved. Don't push.
- This Mac has 8 GB and other sessions are running. Run anything heavy (a browser, a full build) through `tools/solo`, e.g. `tools/solo bunx playwright test`, with one worker, and close what you open. Use the Playwright in `apps/web`, not the shared MCP browser. Don't start subagents.
- Look at your own work: take screenshots, open them, and be hard on them.
- Finish with `bun run test`, `bun run check-types` and `bun run lint` passing. Then write `docs/handoff/21-web-editor.REPORT.md` (what's built, decisions and why, what you tested, what you didn't, open questions), commit, and message `web-lead`.
