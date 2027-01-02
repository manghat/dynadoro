# 34 · The new Mac editor, ready for the owner to try; then what's left

The Mac app is to run the web app's editor (`apps/web`) in place of `web/`. It's built behind `./build.sh --unified` and has had one tryout. This session finds and fixes what's wrong, tests what hasn't been, and gets it to where the owner can try it on real pages. It also brings instant sync to the Mac, since `apps/web` already listens for changes.

Read first: `CLAUDE.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/REALTIME_SYNC.md` (Phase 2), `docs/SYNC.md`. The code: `apps/web/src/platform/mac.ts` (a close port of the disk functions in `web/app.js`; keep the two the same in what they do to files), `mac/main.swift`, `apps/web/src/editor/controller.ts`.

## Decided, don't reopen
- Pages are Markdown files on the Mac. `~/Dynadoro` for new installs; iCloud isn't how devices sync. Dynadoro Sync is the paid feature.
- `web/` stays the default build until the owner has used the new one and says so.
- Yjs and live typing together are on hold. Don't start them.

## Where it stands (2 Jan 2027)
- The sync server is live on Cloudflare (`apps/edge`) at www.dynadoro.app. Vercel passes `/api/*` on to it.
- The tryout, with made-up pages: outside edits, new files, subfolders, renames, moves, delete and restore, quick successive edits, SIGTERM and relaunch, and old editor → new → old all kept every word. 5.6 MB, window at 2.0 s on first launch and 1.1 s after, idle CPU near 0.
- Fixed since: a saved `sync.json` stopped every launch after the first (`jsonString` in `mac/main.swift`). It was missed because only a first launch was checked. Always test a second launch, and signed in as well as out.

## 1. The new Mac editor
Find out and fix:
1. **Answers that lag.** After a file changed outside the app, the text and header totals updated, but the new line had no circles and `? left` kept its old answer until later. The window was covered at the time, so WebKit pausing its redraws is the guess, not the finding. See `measure()` and `measuring` in `controller.ts`, and `syncTicker()`. It must be right when the window comes forward, and when it's visible all along.
2. **Once, after old → new → old, the zoom was 0.75 in place of 1.2 and `Today.md` was different.** It didn't happen again in a clean run. Stray keystrokes are a guess. Look for a path in the code that could do it.
3. **Launch time.** The plan says 250 ms; it's 1 to 2 s. Measure with `mac/bench-launch.sh`, compare with the ordinary build, take what's cheap, and report what's left.

Test, with made-up pages: typing (and quitting with ⌘Q straight after), undo, a page made, renamed, moved and deleted in the sidebar (the file goes to the Trash, never just away), the menu bar panel, mini timer, hotkey, timer and notifications, zoom and settings, the `dynadoro://` sign-in return, and sync between it, a browser and the ordinary build, including offline edits on both sides.

Then write the steps for the owner to try it on real pages: the backup, the install, what to look at, and the way back.

## 2. Then, as far as it goes without the owner
- **Next Mac release:** what's changed since 2.16, draft release notes, and a list of what to check. Don't bump the version or publish.
- **Ringing when the app is closed:** built in `apps/edge` (`PushDO`), off without `PUSH_KEY`. Check it against local `wrangler dev`, and draft the privacy section (`server/README.md` has the words). Turning it on is the owner's.
- **Payments:** look at opening the checkout from the Mac app, and coming back after a failed renewal, against the pretend Polar in the tests.
- **"Things to try":** read `30-try-list.REPORT.md` and say what the smallest first version would take. Don't build it.

## Rules
- **The owner's data is never a test.** Their app is running from `~/Applications`, signed in to the live account. Don't quit it, install over it, or open or change `~/Documents/Dynadoro` or `~/Library/Application Support/Tempo`. Run test copies straight from this worktree's `dist/` with `CFFIXED_USER_HOME` set to a scratch folder (for `mac/bench-launch.sh`, pass a number of sample pages: its default copies the real ones). Stop only processes you started, by id.
- **Sync tests use a local server** (`wrangler dev`, or `server/`) or the test one (`dynadoro-edge-test`), with made-up accounts. Never www.dynadoro.app or `dynadoro-edge`.
- This overrides CLAUDE.md's "always finish with `./build.sh --install`": don't install. The owner decides when.
- Don't push, merge, deploy, release, or change anything on Cloudflare, Vercel, Upstash, Polar or Google. Work on branch `ux/mac-editor` in this worktree only; local commits there are fine.
- Secrets: the repo is public. Don't read, print or commit any.
- Browser: if you need one, ask the owner which to use. Project test suites with Playwright are fine to run.
- Mind the usage. Do small things yourself; give long mechanical runs to a cheaper subagent. Run suites side by side in groups, not all at once: `push.test.ts` is timing-sensitive and fails on a busy Mac.
- Run the full checks before calling anything done, and say plainly what wasn't tested.
- Stop and ask when something needs the owner's decision, or if any test loses or changes writing in a way you can't explain.

## When done
Write `docs/handoff/34-mac-editor.REPORT.md`: what was wrong and why, what was tested and how, what wasn't, launch numbers, the owner's steps for trying it, and questions for the owner.
