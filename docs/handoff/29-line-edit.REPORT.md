# 29 · Editing one bullet together: report

**Ready to merge.** Built in both apps, merged with main `c959996` (Dates, 2.12). Not pushed, installed or deployed.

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
Random runs with Dates merged in (`9936c57`; 2.12 on `6327ea4`, which only changes the test). Each adds, deletes, ticks, renumbers, dates and moves lines, the bullet too, with dropped connections, lost answers and reloads. Where nothing older is about, each line must keep the last date it was given.

| | Passed |
|---|---|
| Two devices each | 250 of 250 |
| On a page someone else edits | 250 of 250 |
| Page shared whole, with an account | 150 of 150 |
| Page shared whole, no account | 150 of 150 |
| Without accounts | 150 of 150 |
| With a Mac on 2.12 | 250 of 250, and 900 of 900 with main's sync files, which are the same |
| With a Mac on 2.9.4; on 2.10; both | 50 of 50 each |
| Shared page with a 2.10 Mac; page someone edits in 2.10 | 50 of 50 each |
| With a Mac on 2.11 | 499 of 500 (see Known limits) |

Before Dates, `03835a5` passed 250 of 250 with each of 2.9.4, 2.10 and 2.11.

**One alarm, which was the test's.** With a 2.11 Mac a private line reached the room in 2 runs. 2.11 had doubled a line with another under it, and the bullet was paused. The test's stand-in for the owner then deleted only the top line of the second copy, so the one under it slid under the bullet, and pressed Resume. One run was traced; the other couldn't be replayed. The stand-in is fixed, and no private line got out in the 750 runs since.

| | |
|---|---|
| Sync, markdown and push tests | files 140 pass, 6 skipped; Redis 121 pass (sync only) |
| Unit tests | core 142, sync 107, web 114, all pass |
| Types, lint | clean |
| Whole browser suite, on `9936c57` | 475 pass, 281 skipped, 0 failed |
| `phone-open` and `edit-together`, after main's test fixes | 26 pass, 16 skipped |
| `./build.sh`, on the last merge | builds; `app.js`, `client.js` and `merge.js` in it match |

## Known limits
- **With a 2.11 Mac, rarely, the two sides can differ** (1 of the last 500 runs; earlier also one line back three times and one pause that didn't end). 2.11 doesn't know dates and doubles a line that moved and got one. Updating that Mac is the way out. 2.12 doesn't do it, and the normal suite now uses 2.12 instead of 2.11.
- **Rarely, a line added under the shared one ends up beside it** (1 run of 250 here, 1 of 160 in the lead's check, traced from seed 2174224). It takes someone with the whole page moving the shared line while the owner's device adds to it. The owner keeps the line, the other person doesn't see it, and nothing private gets out (docs/SYNC.md, Known limits).
- **A deleted line can come back,** rarely twice, when it was deleted on one device and changed on another. The test allows it.
- **Already on main, not from this work:** lines with nearly identical names, moved on two devices at once, can double or go missing when a page merges. 2,290 of 20,000 deliberately extreme cases; none of 20,000 with distinct names. Measured before Dates.
- **`push.test.ts` can fail on a busy Mac.** It gives the app a fixed 120 or 450 ms to send. Same code and test as main.

## Not tested
- The Mac app's own window: built, not opened.
- WebKit, Firefox, tablet size, the light theme, a screen reader.
- The live server or real Upstash.
- The whole browser suite after main's last change (asking before a folder of other files is used).

## Open questions for the owner
None.
