# 23 · Web platform: report

Storage, moving in, sync, accounts, installing, offline, sound and notifications are built, on the real core, shell and editor. The app code was last changed in bc2a540, which has `web-next` at 18e7eb4.

## To merge it
- **Swap the stand-in** in `apps/web/src/main.tsx`: import `createPlatform` from `./platform`. I left that line alone and tested with the swap uncommitted. `e2e/platform-app.spec.ts` needs it.
- **Tests that used `window.standin`** can open the app with `?test` and use `window.DynadoroTest` (`TestHook` in `src/platform/index.ts`):
  - `core`: read `core.state`; `core.replace(change, "sync")` is a change from another device.
  - `flush()`: resolves once everything is on disk. Use it before a reload, in place of reading `sessionStorage.standin`.
  - `status({ storage: "full" })`: shows a trouble or an offer, in place of `?storage=`, `?sync=` and `?offer=`. `{}` goes back to the truth.
  - A first visit has one page, not two, so a test that wants "Launch" adds it with `core.replace`.
- **Outside my folders**: `apps/web/public/icons/` (made by `src/platform/make-icons.mjs`), the `apple-touch-icon` line in `apps/web/index.html`, and `bun.lock`.
- **New dependencies**: `jsqr` reads QR codes where the browser can't (iPhone); it loads only when scanning. `fake-indexeddb` is for tests.

## What's built
- **Keeping** (`src/state`): pages and sync state go to IndexedDB in one transaction, within 150 ms of a change and when the tab goes away. Tabs merge what they each hold. A full disk or private mode is said, and the app keeps working.
- **One tab leads**: the one in front. It keeps the clock, rings and syncs.
- **Moving in**: pages, settings, a running timer and the signed-in session come from the old app. The old copy is left where it was.
- **Sync** (`src/platform/sync.ts`, `packages/sync`): the shipped client, merge rules and timings, with sign-in, recovery key, sign out, delete, own server, live links, and adding a device by QR.
- **Clock and sound**: chimes, ambience, the one-minute warning, notifications, wake lock, tab title and badge.
- **Installing**: manifest, icons, shortcuts, share target, offline, updates that wait, and one quiet offer at a time.
- **Deploying**: `vercel.json` builds to `site/app`, with security headers and a CSP.

## Decisions, and why
- **Joining an account keeps a running timer.** The shipped client does this itself since 2.9.2 (`web/sync/client.js`, docs/SYNC.md), so the web app's own rule (`newerRun` in `sync.ts`) is gone. What stays here: a page whose timer runs isn't "untouched". `join.test.ts` covers joining.
- **A write waits until its note is on disk** (`packages/sync/src/wire.ts`). The shipped client now notes each write itself (docs/SYNC.md "When an answer is lost"), so my own notes are gone, along with the code that asked the server about them. No released version had saved them, so nothing needs moving over. The wire keeps what the client can't do in a browser:
  - It saves the pages and the client's state before each write leaves. IndexedDB saves a moment later, unlike localStorage. Without this, a tab killed on the way comes back with the same words twice; a test shows it.
  - It gives up after 25 seconds, and counts an answer cut off half way as lost.
  - It stops as soon as another tab leads.
- **The core is asked four times a second, whatever the timer is doing**, so an edit to a running plan is followed soon after it settles. A visible tab that isn't leading asks too, but never ends a block.
- **Who hears an edit that moves the timer on**: always, if it was made here. If it came from elsewhere, only the device in use.
- **A block that ended while the tab slept** is told with its real time, not chimed.
- **A chime the browser blocks is dropped**, so it can't sound late at the next tap.
- **An update waits** until no tab has been used for a minute and no timer is running, or you press Restart. A hidden tab counts as unused.
- **One place decides which offer shows, and when** (`src/platform/offer.ts`). One whose moment hasn't come is passed over, so it can't hide another. "Not now" to an update holds for that visit; the update still goes in by itself once nobody is using the app.
- **Whether the server can sync is asked again after no answer**: on coming online, on focus (at most every 5 seconds), and once a minute while the page is in view. A plain "no" isn't asked again by the clock.
- **An imported `.md` is cleaned** (`cleanPage` in `files.ts`): only the right types, and only numbers and dates every app can write back. Its id isn't used.
- **`frame-ancestors 'self'`**: our own site may want to show the app, and other sites still can't.
- **The QR code holds the key and is only shown on screen.** It isn't a web address, so scanning it with a phone's camera sends nothing anywhere.

## When a server hangs
- **Writing and saving here never wait** for a server (tested).
- **Syncing can wait.** The shipped client goes one address at a time, links before the account, so a request that hangs holds up the rest of that round for up to 25 seconds. My notes used to let the other addresses go on after an unanswered write; with them gone, that case waits too. Nothing is lost or doubled (tested), it's only later. The fix looks to be in `web/sync/client.js`, which isn't mine.

## First load
- **Now 277,628 bytes gzipped, under the owner's 280 KB limit.** It was 279,178 on a4ca3b6, just before push moved out, measured the same way (index, routes, `p._id` and what they import). The push code is its own file of 2,598 bytes. The figures below are older.
- **Push comes just after the page** (`src/platform/push-late.ts`): half a second after start, or at once if a timer is started, the page is hidden, Settings asks or the service worker does. What happened meanwhile is passed on. If it can't be fetched it's tried again after 15 seconds, when the connection is back, or when it's next needed.
- **One change in behaviour:** where notifications are allowed, the app asks the server on opening whether it sends pushes, so the switch should be there before Settings opens. It used to ask at the first Start or in Settings.
- **Exporting pages stays in first load.** With saving broken and no connection, it may be the only way to rescue someone's writing.
- **269.6 KB gzipped, 19.6 over budget**, with the platform, measured on bc2a540. The lead measured 257.1 without it, so **the platform adds 12.5**. What's left of mine is needed to open and save pages, keep time and sync.
- Rough shares, worked out on d7bd492 from unminified sizes, so good for order only: React DOM 90, CodeMirror 74 with its parser, the router 28, our editor 19, the shell 13, `cn` 7.
- Gzipped alone, on 9949665 (`wire.ts` has shrunk a lot since): sync client 4.1 KB, merge rules 2.1, `sync.ts` 2.1, `wire.ts` 0.8.
- **I'd keep the sync client in first load.** The merge rules have to stay anyway (saving and the editor use them), so waiting saves about 4 KB of the 20. No writing would be at risk, since saving doesn't go through the client. What would be:
  - Signing in, or opening a live link, has to wait for a second download, and fails if that download does.
  - Someone signs in in another tab: this one has no client when it takes the lead, so it doesn't sync or know which device should ring until the client arrives.
  - Every caller of `linked`, `quiet` and `account` needs an answer for "not here yet", and a wrong one is hard to notice.

## Tested
- On bc2a540, `check-types` and `lint` are clean, and these pass: 66 tests in `apps/web` (some are the shell's and editor's), 40 in core, 107 in `packages/sync` on files and a pretend Redis.
- **Lost answers**, on an account and on a live link: seven edits after a write whose answer never came, or was cut off half way, and the same seven after the tab was killed as its write left. The killed tab is also tested on the real store and keeper.
- Three tabs on a slow disk, with edits, saves and refreshes at random moments: every line is there once in every tab.
- The timer on the real core: an edit to the running line while running, paused, by sync, in a following tab and in a hidden one; who hears it; a block that waits for you.
- Joining an account from a first visit with its timer running, against the real server, both ways round.
- Moving in, against state made by the real old app, twice.
- `tests/sync.test.mjs` on bc2a540: 30 passed and 4 skipped on files, 34 passed on the pretend Redis.
- The `vercel.json` build command ran locally, before the shell and editor were in.

## Browser runs
Chromium and WebKit, on bc2a540, with the platform swapped into `main.tsx`:

| Run | Result |
|---|---|
| `platform-app.spec.ts`, the real build: offline, taking over from the old app, updates, shared text, who rings, full disk, notifications and wake lock, a timer shared with the shipped app, an edit to the running line, the `?test` hook | 19 passed, 1 skipped (WebKit has no wake lock here) |
| `platform.spec.ts`, a bare page on the dev server: closing the tab at once, two tabs, no database, two devices offline, QR, both ways with the shipped app, live links, an old visitor mid-run, sign out and delete | 18 passed |

Failures along the way, both in the tests:
- **"Two tabs side by side"** lost a line on 7745f9e. The test replaced one tab's whole text with a fixed one, which deletes the other tab's line if it has already arrived. In 32 tries, the line was kept all 12 times it hadn't arrived and deleted all 20 times it had. Now each tab adds to the text it holds.
- **"Survives the tab being closed at once"** ran out of its 30 seconds on a busy Mac. It has 90 now, with the same checks.

**Push loading late**, on top of a4ca3b6:
- 104 unit tests in `apps/web` pass, 8 of them for the late loading. `push.test.ts` passed 20 runs of 20. It used to fail about 1 in 12, because an end time read from two looks at the clock can be 1 ms out; it allows 2 ms now, on times only.
- `push.spec.ts` in the full Chromium: 4 passed. Starting a timer as the app opens and closing it at once passed 10 of 10, on the builds from before and after. That test says the page is hidden, then closes it 150 ms later; a real phone wasn't tried.
- `platform.spec.ts`, Chromium and WebKit: 18 passed.
- `platform-app.spec.ts`, Chromium and WebKit: 19 passed, 1 skipped, 4 failed, all in WebKit, on a very busy Mac (load about 130). On a calmer one those four passed 3 times each on both builds. Only one of the four errors was kept in full: a 30-second timeout.

**With main (2.9.2) merged and the old joining rule gone**, on 8b1fde6: `platform-app.spec.ts` 23 passed, 1 skipped, those four included; `platform.spec.ts` 18; `push.spec.ts` 4; `apps/web` unit tests 106; `packages/sync` 107; `tests/sync.test.mjs` 40 and 4 skipped on files, 44 on the pretend Redis. First load: 277,562 bytes gzipped.

## Not tested
- A real iPhone or Android: installing, notifications, the camera, the wake lock, sound from the Home Screen.
- Real Google sign-in, and a real Vercel deploy with these headers.
- A disk that is really full, and a notification really drawn by the system. Headless browsers allow neither, so the tests make the write fail and listen for what the app asks to show.
- Firefox and Windows.

## Not done
- **Manifest screenshots**, which the brief asks for. They need the finished app on screen.

## Known limits
- A page nobody has touched since it loaded may stay silent: browsers block sound until a tap or a key.
- A closed app rings only where the server has a push key and the browser takes pushes (brief 24).

## Open questions
1. Should a hanging server hold up the other addresses in `web/sync/client.js`, or should that be fixed there for every app? The lead says a fix is wanted, after the web app is finished.
