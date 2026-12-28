# 19 · The web app: report

A new web app and a new launch page, built by six agents and put together here. The builders' own reports are 20 to 25.

## What's built
- **The web app** at `/app/` (`apps/web`): the shipped app's pages, answers, outline, tags, search, timer and settings, rebuilt so it works by touch. Pages are plain text and stay on the device unless someone signs in or shares one.
- **On a phone**: a bar at the bottom for pages, the timer and a new page; a row of keys above the keyboard; swipe to check off or start, hold to move a line, hold a number to change it.
- **Installable, and opens with no network.** Old visitors keep their address, pages, settings, session and running timer.
- **Sync, sign-in and live links** with the same server and the same data as the Mac app. A second device can scan the recovery key as a QR code.
- **Ringing when the app is closed**, built and switched off (see "For you").
- **The launch page** (`site/`) leads with the web app. Its two live pages run on the app's own parser and timer.
- **Two fixes for the shipped app**, released as 2.9.2: an edit from elsewhere keeps your selection, and joining an account keeps the timer that's going.

## What was tested
On the merged code (366dcd8), on this Mac:

| Check | Result |
|---|---|
| Browser tests on the real build: desktop, tablet, phone in Chromium; desktop and iPhone size in WebKit | 229 passed, 0 failed |
| The same on the dev server, with every editor test | 894 passed, 0 failed |
| Ringing with the app closed, full Chromium, a stand-in push service | 4 passed |
| Types, lint, unit tests | pass (core 40, sync 107, web 106) |
| `node --test tests/*.test.mjs` (sync, push server, Markdown) | 65 passed, 4 skipped (they need Redis) |
| First load | 278 KB of JavaScript gzipped; the limit is 280 |
| Vercel's own install and build commands, from a clean copy | works |
| Today's live site switching to the new one under a visitor, in Chromium and WebKit | pages, theme and running timer come along; opens with no network; going back to the old version finds its pages again |
| Every screen at 390x844, 820x1180 and 1440x900, light and dark, both browsers | no page errors, nothing wider than the screen, ready to write on in 0.1 to 0.3 s |

Skipped tests are ones that don't apply to a screen size or browser. An earlier run on the real build had 20 iPhone-size failures in a row; the display had gone to sleep, and all of them passed with it awake. Pictures are in `19-web/`.

## Not tested
- **A real iPhone or Android phone.** Everything on phones was a phone-sized browser on this Mac: no real keyboard, autocorrect, dictation, Home Screen install, notifications, camera or screen lock.
- **Signing in with Google on the live site**, and a real account in daily use. Sign-in was tested against a local server with a stand-in for Google.
- Firefox, Windows, and a screen reader.
- Real push services and Vercel Queues.
- Updating an installed Mac app to 2.9.2. `./build.sh --install` wasn't run either: the brief says to leave the installed app alone.

## Known limits
- **With the app closed, or a phone's screen off, a block's end is silent** until ringing is turned on.
- A link that doesn't open, followed while the app is running, leaves an extra step in the history, so the next Back can seem to do nothing.
- Rewriting the whole line while the timer asks "done?" about it loses the question; changing only its number doesn't. The shipped app may do the same.
- `Research - 3 #deep` is read as a note in both apps, though PRODUCT.md says a tagged line stays a task.
- After a line is renamed, `run.from` and `run.won.next` keep its old name.
- Two devices giving one line two different numbers keep both lines. An old and a new version of the app syncing together can still double a line.
- When joining an account, this device's timer wins over one that already ended there, even if that ended later.
- Two tabs on one page share its zoom.
- On a phone the fold arrows are 38px and the key row's − and + are 36px, under the 44px aim.
- A sync server that hangs can hold up a round for up to 25 seconds. The fix belongs in `web/sync/client.js`, which the Mac app ships too, so it waits for you.

## For you
1. **Turn on ringing for closed phones?** It needs one key and Vercel Queues, which is in public beta. Steps and costs are in `server/README.md`, "Push". Try it on a real phone first.
2. If you do: should it be on for everyone who allows notifications? And should a later Mac release cancel a phone's rings when you change the timer on the Mac?
3. **Fix the hanging server** in the Mac app's sync code in a later release?

## Try it
- Live: https://www.dynadoro.app/app/
- Here: `bun install`, then `bun run dev`. For the launch page, see README, "Launch page".
- Tests: `bun run test`, `bun run check-types`, `bun run lint`, `node --test tests/*.test.mjs`, and `E2E_ALL=1 bun run e2e` (add `E2E_BUILD=1` for the real build). Keep the display awake (`caffeinate -d`): headless WebKit stops drawing when it sleeps, and tests then fail for no reason.

## Shipping it
A push to `main` builds and deploys the site (`vercel.json`). To go back: `git revert -m 1 <the merge>` and push, or promote the earlier deployment in Vercel. The old app finds its own pages again, as they were on the day someone moved; what they wrote in the new app since then stays in the new app's storage.
