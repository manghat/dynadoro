# 27 · View-only links, and sharing one line: report

Branch `ux/link-share`, not pushed or installed. Built in the web app and in `web/`. The design is in docs/SYNC.md, "View-only links"; what's decided is in docs/PRODUCT.md.

## For the owner to decide
Each has a safe choice in place.

1. **Logged pomodoros aren't shown to viewers.** They aren't shared, so a viewer sees "4", not "2/4". Ticked lines do show. `? left`, `? done` and `? wins` have no answer there, because it would be wrong. Showing progress would mean sending it. Do you want that?
2. **A deleted line ends its link** after a minute (ten if the deletion came from another device), and the app says so. Undo or paste within that time keeps it.
3. **"Edit together" isn't offered with a line open.** It didn't fall out naturally: the same words would have two sources, which is what doubled lines in 2.9.
4. **The web viewer has no "Open in the Mac app".** Macs up to 2.9.4 would say the link is broken. It can be added once most Macs have this release.

## What it does
- **Share is about what's open.** The menu's first words say "Sharing the whole page", or "Sharing **MVP scoping** and what's under it, not the rest of the page". Send a copy follows the same rule, also from the Mac's File menu (⇧⌘C).
- **View only** makes a link and copies it. After that the menu has "Copy view-only link" and "End view-only link". The page's menu lists lines shared by themselves.
- **Whoever opens it** sees "View only", changes within a few seconds, and Keep a copy. When it ends, what was there stays on screen and it says so. A reload shows it again until then.
- In the web app, a zoomed line now has a Share button (on a phone, the "…" button). It had none.

## How it holds
- A view-only link is a separate published copy with its own ID and key. The writing secret isn't in the link, and the server refuses writes without it.
- A line's link is made from the branch alone (`branchPage`), so the rest of the page never reaches the code that encrypts. The sync tests decrypt what's stored and search it for words from the rest of the page.
- Protocol changes are additions. No app state changed shape, so there's no migration.

## Before merging and releasing
- **The server must be deployed for view-only links to work.** Against an older one the app says "This server can't make view-only links yet."
- An app that doesn't know these links says the link doesn't open: Macs up to 2.9.4, and a web app still running from an older cache.
- With all the sharer's devices closed, viewers see the last version. That includes changes someone else makes through the editable link.

## Existing functions changed
- `web/app.js`: `packPage`, `copyLink`, `openShared`, `routeShared`, `applyDisk`, `syncChanged`, `renderShareMenu`, `renderSync` (its button part is now `renderShareBtn`), `renderAll`.
- `apps/web`: `ShareItems`, `PageMenus` (its Share part is now `ShareMenu`), `ZoomHead` (**phone-zoom may touch this too**), `LineText` (optional `links`), `packPage`, `sendCopy`, `openLink`.
- `server/`: the `/api/rooms` routes also serve `/api/views`; `peek` also answers `owner`.

## Tested
| | Result |
|---|---|
| `tests/sync.test.mjs`, files | 65 pass, 5 skipped (Redis only) |
| the same, `STORE=redis` | 70 pass |
| Other `tests/*.test.mjs` | 25 pass |
| `bun run test` | core 49, sync 107, web 106, all pass |
| `bun run check-types`, `bun run lint` | clean |
| `e2e/view-only.spec.ts`, desktop and phone | 5 pass, 1 skipped (the shipped app, desktop only) |
| Whole e2e suite | 351 pass, 204 skipped, **1 fails, and fails on `main`'s code too** (below) |
| `./build.sh` | builds; the app in `dist/` has this `web/app.js` and `client.js`. Not opened or installed |

The new e2e tests cover both apps: sharing a page and a line, changes arriving, ending, Keep a copy, a copy of a line, and links made in each app opened in the other. I looked at screenshots of the menus and viewers in the dark theme.

**The failing test** is "a key costs less than a frame on a page of 500 lines" (`editor-live.spec.ts`, limit 16 ms). It was run in turn on this branch and on 5f51864, where the branch starts, with the Mac busy (load 10 to 25). In the three rounds that started with this branch, medians were 20 to 31 ms here and 20 to 33 ms there. Neither passed once, and this branch doesn't change the editor. Worth running again on a quiet Mac.

## Not tested
- The Mac app itself: the shipped code ran in Chromium, not in its own window. Not tried: copying through the native bridge, the File menu, and a `dynadoro://` view-only link.
- WebKit and Firefox, the tablet size, the light theme, and a screen reader.
- A real Upstash server. The Redis tests use a stand-in.
- Zooming into a line inside a code block. Share then falls back to the whole page, and says so; there's no test for it.
- The viewer losing its connection. The code handles it, but no browser test covers it.
