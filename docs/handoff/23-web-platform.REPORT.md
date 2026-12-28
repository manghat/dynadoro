# 23 · Web platform: report

Storage, moving in, sync, accounts, installing, offline, sound and notifications are built, on the real core. **The browser runs on the final code are still queued** (see "Browser runs"), so don't take this as proven in a browser yet.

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
- **295 KB gzipped, 45 over budget**, with the real shell, editor and platform (d7bd492). It was 296 at 2a445b8, before my Settings rows and QR code maker moved out, so that saved little.
- Rough shares, worked out from unminified sizes, so good for order and not for exact figures: React DOM 90, CodeMirror 74 with its parser, the router 28, our editor 19, the shell 13, `cn` 7.
- **The platform's share is about 15 KB**: `src/platform` 7, `src/state` 3, the sync client, merge rules and wire about 4 to 5. What's left of mine is needed to open and save pages, keep time and sync, so the 45 KB has to come from somewhere else.
- Gzipped alone: sync client 4.1 KB, merge rules 2.1, `sync.ts` 2.1, `wire.ts` 0.8.
- **I'd keep the sync client in first load.** The merge rules have to stay anyway (saving and the editor use them), so waiting saves about 4 KB of the 46. No writing would be at risk, since saving doesn't go through the client. What would be:
  - Signing in, or opening a live link, has to wait for a second download, and fails if that download does.
  - Someone signs in in another tab: this one has no client when it takes the lead, so it doesn't sync or know which device should ring until the client arrives.
  - Every caller of `linked`, `quiet` and `account` needs an answer for "not here yet", and a wrong one is hard to notice.

## Tested
- `bun run test`, `check-types` and `lint` pass on the final code: 55 tests in `apps/web` (some are the shell's and editor's), 9 in `packages/sync` on files and a pretend Redis, 32 in core.
- The timer on the real core: an edit to the running line while running, paused, by sync, in a following tab and in a hidden one; who hears it; a block that waits for you.
- Moving in, against state made by the real old app, twice.
- `tests/sync.test.mjs` passed on files and Redis, before the last merges.
- The `vercel.json` build command ran locally, before the shell and editor were in.

## Browser runs
| Run | Last result | On the final code |
|---|---|---|
| `platform.spec.ts`, a bare page on the dev server: closing the tab at once, two tabs, no database, two devices offline, QR, both ways with the shipped app, live links, an old visitor mid-run, sign out and delete | 18 of 18, Chromium and WebKit | **queued** |
| `platform-app.spec.ts`, the real build with the stand-in editor: offline, taking over from the old app, updates, shared text, who rings, full disk, notifications and wake lock, a timer shared with the shipped app | 15 passed, 1 skipped | replaced by the next row |
| The same on the real editor, plus an edit to the running line | **9 of 18 failed**, all while typing into the page | **queued** |
| The `?test` hook | never run | **queued** |

I read the error behind one of those nine tests, in both engines: the editor crashed when a page was replaced with a shorter one. The editor's 6e159d4 says it fixes that, and it's merged here. I haven't confirmed that it clears all nine.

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
2. Should the Mac app get the same protection against a doubled line?
