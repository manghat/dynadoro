# 29 · Editing one bullet together: report

**Don't ship this yet.** It's built in both apps and holds when every device on the owner's account is up to date. With a Mac on 2.10 or earlier signed in to the same account, it isn't safe:

- **A private line can be shared.** If the older Mac moves the shared bullet while another device writes in the same place, that writing can land under the bullet, and the next newer device sends it. Reproduced directly with 2.9.4's merge.
- **Lines can leave the other person's copy, or double.** 8 of 250 random runs with a 2.9.4 Mac failed: 7 with lines missing on the other side (they stay on the owner's page), 1 with a line there twice.

The older app merges the page whole and doesn't know where the bullet ends. Newer devices can't repair it afterwards: it looks the same as the owner moving those lines on purpose. The brief says to stop and report when the random test can't be made to pass reliably, so this stops here.

**Safe to take now: `aa280ee` alone.** It fixes a doubling bug that is already on main, in 2.10 and in 2.9.4, without this feature: a line moved on one device and changed on another came back as two. It applies to main by itself.

It's on `ux/line-edit`: not pushed, merged, installed or deployed. Never ship `0f2acf4` without `05f302b`, which fixes a leak of a private line between up-to-date devices.

## What's built
Open a bullet, Share → **Edit together**, send the link. The other person gets that bullet and what's under it as a page of their own, and changes go both ways. The page's Share menu lists the bullets edited together. Ending the link leaves both sides with what they have. Web app and `web/`; no CSS, server or state shape changes.

## Decisions and why
The full design is in `docs/SYNC.md`, "Editing one line together".

- **One place decides a shared bullet's words:** the account if the page is in one and isn't shared whole, otherwise one device. An edit then has one way in and can't meet itself coming round another way.
- **The link's record is kept in the account's settings** (`line.<id>`). Versions up to 2.10 carry settings they don't know, and drop other unknown parts.
- **The bullet is merged apart from the rest of the page,** so nothing beside it can slip in under it.
- **When it isn't certain which line is the shared one, nothing is sent or taken in.**

## Commits
| | |
|---|---|
| `dddf28f` | The design |
| `606bb7d` | The random-edit test, before the feature |
| `0f2acf4` | The feature |
| `aa280ee` | The merge fix, for main |
| `05f302b` | The leak fix, a harder random test, a direct test for each bug found |
| this one | Report, docs, a selector in a browser test |

## Existing functions changed
- **`web/sync/client.js`:** `syncAccount`, `syncRoom`, `share`, `join`, `sync`, `go`, `accountTurn`, `sending`, `forget`, `agreed`, `withViews`, `plain`, `snapshot`, `firstJoin`, `put`, `follow`, `locate`, `signOutHere`, `deleteAccount`, `active`.
- **`web/sync/merge.js`:** `mergeText` (calls the new `moves`).
- **`web/app.js`:** `syncHost`, `renderShareMenu`, `editable`, `stopShare`, `liveLink`, `renderShareBtn`.
- **`apps/web/src`:** `platform/index.ts`, `platform/sync.ts`, `shell/items.tsx`, `menus.tsx`, `ports.ts`. **`packages/sync`:** types and the test's mock.

## Tested
Random runs on `05f302b`, 250 each. Every run adds, deletes, ticks and re-numbers lines, including at the left edge and straight after the bullet, with dropped connections, lost answers and reloads.

| | Bullet moved too | Passed |
|---|---|---|
| Two devices each | yes | 250 |
| Without accounts | yes | 250 |
| On a page also shared whole, with an account | yes | 250 |
| On a page also shared whole, without | yes | 250 |
| **With a 2.9.4 Mac on the account** | no | **242, 8 failed** |
| Whole-page link, for comparison | no | 250 |
| Whole-page link with a 2.9.4 Mac | no | 250 |

The test allows a line that someone *deleted* to come back twice, which I loosened along the way. Any other line must be there exactly once. In these runs it never happened, so it could be made strict again.

| | |
|---|---|
| Sync tests on `05f302b` | files 95 pass, 6 skipped; Redis 101 pass |
| Markdown and push tests | 25 pass |
| `bun run test` | core 70, sync 107, web 107, all pass |
| `check-types`, `lint`, `node --check` | clean |
| Whole browser suite | 434 pass, 265 skipped, 1 failed |
| `./build.sh` | builds; `app.js`, `client.js` and `merge.js` in it match |
| `aa280ee` alone on main | sync tests: files 76 pass, 6 skipped; Redis 82 pass. Markdown and push 25 pass |
| `aa280ee`, 60,000 random merges | lines doubled by this bug: 3,308 before, 0 after; none lost |

- **The one browser failure was the test's own selector:** on a phone two buttons are called "Stop sharing". Fixed in this commit; that file then passed at both sizes (10 pass, 2 skipped). The whole suite wasn't run again.
- **The normal sync suite can fail now and then** on this branch: it includes 12 random runs with the 2.9.4 Mac.
- Brief 27's gaps are covered: a line inside a code block, and a viewer losing the connection.

## Not tested
- 2.10 itself as the older Mac. Only 2.9.4 was; 2.10 merges the same way.
- The Mac app's own window: it was built, not opened.
- WebKit, Firefox, tablet size, the light theme, a screen reader.
- The live server or real Upstash.
- This branch merged with today's main. `aa280ee` on main: no browser suite, `bun run test` or Mac build.

## Open questions for the owner
1. **How should this be released?**
   - **Pause when an older app has written (my suggestion).** Versions up to 2.10 drop parts of the account they don't know. A mark kept there would go missing after one writes, and a newer device could pause the bullet before sending anything. Not built or tested. It needs the random test to pass with both 2.9.4 and 2.10.
   - **Wait until every Mac on the account is updated.** Nothing to build, but nothing stops an older one signing in later.
2. **On a page that's also shared whole, one device keeps the bullet.** If that device is gone for good, the link has to be ended and made again. Is that acceptable?
