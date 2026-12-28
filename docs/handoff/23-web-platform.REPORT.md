# 23 · Web platform: report

Storage, moving in, sync, accounts, installing, offline, sound and notifications are built, on the real core, shell and editor. The app code was last changed in 7745f9e, which has `web-next` at a6620bb (with sync-snappy). 8dd6199 after it changes only tests.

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
- **Joining an account keeps a running timer** (`newerRun` in `sync.ts`). The shipped client takes the account's timer over this device's, even when the account has none, and drops a page the account already has. Here, **only while joining**, the timer touched last stays, a page whose timer runs isn't "untouched", and if the page gives way to the same one from the account, the timer goes on there. In every other round the shipped rules decide, so End or Pause from a device with a slow clock counts.
- **A write is noted before it's sent** (`packages/sync/src/wire.ts`), one note for each address. If the answer is lost, the next round asks the server whether the write landed before sending more. I lost the answer to six edits, on an account and on a link: the shipped client alone got all six wrong, with the notes all six came out right. The tests in `wire.test.ts` keep the second half. The Mac app still has that gap.
- **An address with an unanswered write waits; the others don't.** See "When a server hangs".
- **The core is asked four times a second, whatever the timer is doing**, so an edit to a running plan is followed soon after it settles. A visible tab that isn't leading asks too, but never ends a block.
- **Who hears an edit that moves the timer on**: always, if it was made here. If it came from elsewhere, only the device in use.
- **A block that ended while the tab slept** is told with its real time, not chimed.
- **A chime the browser blocks is dropped**, so it can't sound late at the next tap.
- **An update waits** until no tab has been used for a minute and no timer is running, or you press Restart. A hidden tab counts as unused.
- **An imported `.md` is cleaned** (`cleanPage` in `files.ts`): only the right types, and only numbers and dates every app can write back. Its id isn't used.
- **`frame-ancestors 'self'`**: our own site may want to show the app, and other sites still can't.
- **The QR code holds the key and is only shown on screen.** It isn't a web address, so scanning it with a phone's camera sends nothing anywhere.

## When a server hangs
- **Writing and saving here never wait** for a server (tested).
- **After an unanswered write**, a round waits up to a second for the answer, once. Then that address sits out and the others sync (tested).
- **With no unanswered write, a hanging request can hold up the rest of that round**, for up to 25 seconds. The shipped client goes one address at a time, links before the account. This is from reading the code, not a test. The fix looks to be in `web/sync/client.js`, which isn't mine.

## First load
- **280.5 KB gzipped, 30.5 over budget**, with the platform, measured on 7745f9e. On 9949665 it was 284.7, and the lead measured 272.0 without the platform, so **the platform added 12.7** then. What's left of mine is needed to open and save pages, keep time and sync.
- Rough shares, worked out on d7bd492 from unminified sizes, so good for order only: React DOM 90, CodeMirror 74 with its parser, the router 28, our editor 19, the shell 13, `cn` 7.
- Gzipped alone, on 9949665: sync client 4.1 KB, merge rules 2.1, `sync.ts` 2.1, `wire.ts` 0.8.
- **I'd keep the sync client in first load.** The merge rules have to stay anyway (saving and the editor use them), so waiting saves about 4 KB of the 30. No writing would be at risk, since saving doesn't go through the client. What would be:
  - Signing in, or opening a live link, has to wait for a second download, and fails if that download does.
  - Someone signs in in another tab: this one has no client when it takes the lead, so it doesn't sync or know which device should ring until the client arrives.
  - Every caller of `linked`, `quiet` and `account` needs an answer for "not here yet", and a wrong one is hard to notice.

## Tested
- `check-types` and `lint` are clean, and 63 tests in `apps/web` pass on 8dd6199 (some are the shell's and editor's).
- On 7745f9e: 40 tests in core, and 37 in `packages/sync` on files and a pretend Redis.
- Three tabs on a slow disk, with edits, saves and refreshes at random moments: every line is there once in every tab.
- The timer on the real core: an edit to the running line while running, paused, by sync, in a following tab and in a hidden one; who hears it; a block that waits for you.
- Joining an account from a first visit with its timer running, against the real server, both ways round.
- Moving in, against state made by the real old app, twice.
- `tests/sync.test.mjs` on 7745f9e: 26 passed and 4 skipped on files, 30 passed on the pretend Redis.
- The `vercel.json` build command ran locally, before the shell and editor were in.

## Browser runs
Chromium and WebKit. The first row is on 7745f9e with the platform swapped into `main.tsx`, the second on 8dd6199:

| Run | Result |
|---|---|
| `platform-app.spec.ts`, the real build: offline, taking over from the old app, updates, shared text, who rings, full disk, notifications and wake lock, a timer shared with the shipped app, an edit to the running line, the `?test` hook | 19 passed, 1 skipped (WebKit has no wake lock here) |
| `platform.spec.ts`, a bare page on the dev server: closing the tab at once, two tabs, no database, two devices offline, QR, both ways with the shipped app, live links, an old visitor mid-run, sign out and delete | 18 passed |

Failures along the way, both in the tests:
- **"Two tabs side by side"** lost a line on 7745f9e. The test replaced one tab's whole text with a fixed one, which deletes the other tab's line if it has already arrived. In 32 tries, the line was kept all 12 times it hadn't arrived and deleted all 20 times it had. Now each tab adds to the text it holds.
- **"Survives the tab being closed at once"** ran out of its 30 seconds on a busy Mac. It has 90 now, with the same checks.

## Not tested
- A real iPhone or Android: installing, notifications, the camera, the wake lock, sound from the Home Screen.
- Real Google sign-in, and a real Vercel deploy with these headers.
- A disk that is really full, and a notification really drawn by the system. Headless browsers allow neither, so the tests make the write fail and listen for what the app asks to show.
- Firefox and Windows.

## Not done
- **Manifest screenshots**, which the brief asks for. They need the finished app on screen.

## Known limits
- A page nobody has touched since it loaded may stay silent: browsers block sound until a tap or a key.
- A closed app can't ring (brief 24).

## Open questions
1. Should a hanging server hold up the other addresses in `web/sync/client.js`, or should that be fixed there for every app?
2. The Mac app shares the joining code, so it probably loses a running timer when it joins an account too. Not tested. Fix it there?
3. Should the Mac app get the same protection against a doubled line?
