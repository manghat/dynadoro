# 23 · Web platform: report

Storage, moving in, sync, accounts, installing, offline, sound and notifications are built, on the real core, shell and editor. Unit tests and both browser suites pass on 9949665, which has `web-next` at 1fc5373.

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
- **Sync** (`src/platform/sync.ts`, `packages/sync`): the shipped client and merge rules, unchanged, with sign-in, recovery key, sign out, delete, own server, live links, and adding a device by QR.
- **Clock and sound**: chimes, ambience, the one-minute warning, notifications, wake lock, tab title and badge.
- **Installing**: manifest, icons, shortcuts, share target, offline, updates that wait, and one quiet offer at a time.
- **Deploying**: `vercel.json` builds to `site/app`, with security headers and a CSP.

## Decisions, and why
- **Joining an account keeps a running timer** (`newerRun` in `sync.ts`). The shipped client takes the account's timer over this device's, even when the account has none, and drops a page the account already has. Here the timer touched last stays, a page whose timer runs isn't "untouched", and if the page gives way to the same one from the account, the timer goes on there.
- **A write is noted before it's sent** (`packages/sync/src/wire.ts`). If the tab dies before the answer comes, the shipped client alone doubles a line edited since. A test shows both. The Mac app still has that gap.
- **The core is asked four times a second, whatever the timer is doing**, so an edit to a running plan is followed soon after it settles. A visible tab that isn't leading asks too, but never ends a block.
- **Who hears an edit that moves the timer on**: always, if it was made here. If it came from elsewhere, only the device in use.
- **A block that ended while the tab slept** is told with its real time, not chimed.
- **A chime the browser blocks is dropped**, so it can't sound late at the next tap.
- **An update waits** until no tab has been used for a minute and no timer is running, or you press Restart. A hidden tab counts as unused.
- **An imported `.md` is cleaned** (`cleanPage` in `files.ts`): only the right types, and only numbers and dates every app can write back. Its id isn't used.
- **`frame-ancestors 'self'`**: our own site may want to show the app, and other sites still can't.
- **The QR code holds the key and is only shown on screen.** It isn't a web address, so scanning it with a phone's camera sends nothing anywhere.

## First load
- **284.7 KB gzipped, 35 over budget**, with the platform, measured on 9949665. The lead measured 272.0 without it, so **the platform adds 12.7**. What's left of mine is needed to open and save pages, keep time and sync.
- Rough shares, worked out on d7bd492 from unminified sizes, so good for order only: React DOM 90, CodeMirror 74 with its parser, the router 28, our editor 19, the shell 13, `cn` 7.
- Gzipped alone: sync client 4.1 KB, merge rules 2.1, `sync.ts` 2.1, `wire.ts` 0.8.
- **I'd keep the sync client in first load.** The merge rules have to stay anyway (saving and the editor use them), so waiting saves about 4 KB of the 35. No writing would be at risk, since saving doesn't go through the client. What would be:
  - Signing in, or opening a live link, has to wait for a second download, and fails if that download does.
  - Someone signs in in another tab: this one has no client when it takes the lead, so it doesn't sync or know which device should ring until the client arrives.
  - Every caller of `linked`, `quiet` and `account` needs an answer for "not here yet", and a wrong one is hard to notice.

## Tested
- `bun run test`, `check-types` and `lint` pass on 9949665: 59 tests in `apps/web` (some are the shell's and editor's), 9 in `packages/sync` on files and a pretend Redis, 32 in core.
- The timer on the real core: an edit to the running line while running, paused, by sync, in a following tab and in a hidden one; who hears it; a block that waits for you.
- Joining an account from a first visit with its timer running, against the real server, both ways round.
- Moving in, against state made by the real old app, twice.
- `tests/sync.test.mjs` passed on files on 9949665. On Redis it last passed before the merges.
- The `vercel.json` build command ran locally, before the shell and editor were in.

## Browser runs
Chromium and WebKit, on 9949665, with the platform swapped into `main.tsx`:

| Run | Result |
|---|---|
| `platform-app.spec.ts`, the real build: offline, taking over from the old app, updates, shared text, who rings, full disk, notifications and wake lock, a timer shared with the shipped app, an edit to the running line, the `?test` hook | 19 passed, 1 skipped (WebKit has no wake lock here) |
| `platform.spec.ts`, a bare page on the dev server: closing the tab at once, two tabs, no database, two devices offline, QR, both ways with the shipped app, live links, an old visitor mid-run, sign out and delete | 18 passed |

An earlier run failed once in "the shipped app and this one, both ways". The trace showed the test typing into the old app before its page was selected, with the text already joined before any sync. The test waits now.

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
1. The 30 seconds between checks in the middle of a block is easy to change (`syncEvery` in `sync.ts`). Is it right for the owner?
2. The Mac app shares the joining code, so it probably loses a running timer when it joins an account too. Not tested. Fix it there?
3. Should the Mac app get the same protection against a doubled line?
