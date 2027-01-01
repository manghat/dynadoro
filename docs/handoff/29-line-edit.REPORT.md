# 29 · Editing one bullet together: report

**Ready to merge.** Built in both apps, merged with main `2e27b05`. Not pushed, installed or deployed.

The owner's call (1 Jan 2027): don't spend more on older Mac versions, be pragmatic, wrap up. The pause for older apps was already built and passing, so it stays.

## What's built
Open a bullet, Share → **Edit together**, send the link. The other person gets that bullet and what's under it as a page of their own, and changes go both ways. Ending the link leaves both sides with what they have. No server or state shape changes.

**It pauses rather than risk sharing something private.** When an older app changes the page, or someone with the whole page changes the bullet, nothing more goes either way until the owner looks and chooses Resume in Share.

## Decisions and why
The design is in `docs/SYNC.md`, "Editing one line together".

- **One place decides a shared bullet's words:** the account, or one device when there's no account or the page is also shared whole. If that one device is gone for good, end the link and make a new one.
- **The bullet is merged apart from the rest of the page,** so nothing beside it slips in under it.
- **Newer devices leave a print of the text they wrote.** A missing or wrong print is how an older app's change is noticed before anything is sent.
- **When it isn't certain which line is the shared one, nothing is sent or taken in.**
- **A bullet too long for its room** stops being resent, says so, and goes through once it's shortened.

## Existing functions changed
- **`web/sync/client.js`:** `syncAccount`, `syncRoom`, `share`, `join`, `sync`, `go`, `accountTurn`, `sending`, `forget`, `agreed`, `withViews`, `plain`, `snapshot`, `firstJoin`, `put`, `follow`, `locate`, `signOutHere`, `deleteAccount`, `active`. The size check and the `joined()` hook from main are both kept.
- **`web/sync/merge.js`:** exports `identity`. The doubling fix is already on main.
- **`web/app.js`:** `syncHost`, `renderShareMenu`, `editable`, `stopShare`, `liveLink`, `renderShareBtn`.
- **`apps/web/src`:** `platform/index.ts`, `platform/sync.ts`, `shell/items.tsx`, `menus.tsx`, `ports.ts`. **`packages/sync`:** types and the test's mock.

## Tested
Random runs on the merge, `03835a5`. Each adds, deletes, ticks, renumbers and moves lines, the bullet too, with dropped connections, lost answers and reloads. No private line got out in any.

| | Passed |
|---|---|
| Two devices each | 250 of 250 |
| On a page someone else edits | 250 of 250 |
| Page shared whole, no account | 250 of 250 |
| Page shared whole, with an account | 100 of 100 |
| Without accounts | 100 of 100 |
| With a Mac on 2.9.4 | 250 of 250 |
| With a Mac on 2.10 | 250 of 250 |
| With a Mac on 2.11 | 250 of 250 |
| Shared page, and a Mac on 2.10 | 250 of 250 |

Stopped after the owner's call, so only run before the merge (`8c49889`), where all passed: two older Macs at once (500), a page someone edits in 2.10 (250).

| | |
|---|---|
| Sync, markdown and push tests | files 121 pass, 6 skipped; Redis 102 pass |
| Unit tests | core 115 and sync 107 pass; web 113 of 114. The one failure is `push.test.ts` (see Known limits); that file alone then passed 3 times of 3 |
| Types, lint | clean |
| Whole browser suite | 457 pass, 281 skipped, 0 failed |
| `./build.sh` | builds; `app.js`, `client.js` and `merge.js` in it match |

## Known limits
- **One unexplained failure, before the merge:** 1 run of 250 with someone else editing the whole page. One of the owner's lines ended up beside the bullet and missing from the other person's copy. The owner kept it and nothing private got out. Four replays and 250 new runs passed.
- **A deleted line can come back,** rarely twice, when it was deleted on one device and changed on another. The test allows it.
- **Already on main, not from this work:** lines with nearly identical names, moved on two devices at once, can double or go missing when a page merges. 2,290 of 20,000 deliberately extreme cases; none of 20,000 with distinct names.
- **`push.test.ts` can fail on a busy Mac.** It gives the app a fixed 120 or 450 ms to send. Same code and test as main.

## Not tested
- The Mac app's own window: built, not opened.
- WebKit, Firefox, tablet size, the light theme, a screen reader.
- The live server or real Upstash.
- Together with Dates, which also changes `web/sync/merge.js`. After merging it, run `node --test tests/sync.test.mjs`.

## Open questions for the owner
None.
