# The web app

The owner asked (Dec 2026) for a full web app: installable, synced, good on a phone, scaffolded with better-t-stack, and gave the go-ahead to rebuild its architecture. The bar: people should be delighted to use it and consider paying for it. This is the design. PRODUCT.md, OUTLINE.md, MODES.md and SYNC.md still decide how Dynadoro behaves; this decides how the web version is built and what a phone adds.

## Shape

```
apps/web        React 19 + Tailwind 4 + CodeMirror 6, a PWA, served at /app/
packages/core   the parser, roll-up, answers and timer. TypeScript, no DOM, no clock of its own
packages/sync   a typed door to web/sync/*.js (the shipped merge and client, loaded as they are)
packages/ui     tokens and a few primitives (Base UI underneath)
web/, mac/      the Mac shell (mac/, Swift, bundling apps/web since 2.17) and the old dependency-free editor (web/, --classic)
server/, api/   the sync server. Same protocol; additions only
```

Bun workspaces and Turborepo. `bun install`, `bun run dev`, `bun run test`, `bun run check-types`, `bun run build`.

## Decisions
1. **`web/` stays vanilla** (kept behind `./build.sh --classic`; since 2.17 the Mac app bundles `apps/web` — see "In the Mac app" below). "No frameworks, no bundler" in CLAUDE.md is about `web/` and `mac/`; `apps/` and `packages/` are the exception the owner asked for.
2. **No backend from the scaffold.** `server/server.mjs` is live, tested, self-hostable, end-to-end encrypted, and shipped Macs talk to it. better-auth, an ORM or tRPC would mean a second account system that can read what people write. So the scaffold is front end only.
3. **The state shape is the contract.** A page, the settings and a running timer sync between this and the Mac app. Never rename, retype or drop a field.
4. **The old app is the oracle.** `packages/core/test/oracle.ts` runs the shipped `web/app.js` headless. The port is right when it gives the same answers, on fixed cases and thousands of random pages and runs. Where they differ, the old app is right unless PRODUCT.md says otherwise.
5. **CodeMirror 6 for the page.** The old editor cancels every `beforeinput`, which fights phone keyboards (autocorrect, swipe typing, dictation, Android composition). CodeMirror handles those, and the page is still plain text.
6. **One door in.** Every button, key and gesture is a `Command` (`packages/core/src/types.ts`). UI never edits state itself.
7. **Works offline, always.** No account, no network needed. Sync is an addition.

## Rules
- The contract is `packages/core/src/types.ts`. Need a change? Tell the lead; don't fork it.
- New dependencies need a reason in your report. No animation library, no state library, no component kit beyond what's there. First load of the app: under 280 KB of JavaScript gzipped (raised from 250 by the owner, Dec 2026, so the page is there to write on at once). It was 268 in Jan 2027. What isn't needed to write on the page comes after it: menus, settings, each place but the page's frame (`shell/router.tsx`), push, and sync for whoever has never used it (`platform/sync-late.ts`; with an account or a link it's there from the start).
- The router is ours (`shell/router.tsx`, with addresses read and written in `shell/places.ts`). The history under it is TanStack's, which Back and its blocking depend on.
- Copy: plain, warm, short. No exclamation marks, no emoji in UI chrome. Reuse the shipped wording where there is some.
- The words-that-come-alive drawings (`web/fx.js`) are an Easter egg: not in this version, and never mentioned anywhere public.
- Accessibility is part of done: keyboard for everything, visible focus, names on icon buttons, 44px touch targets, Reduce Motion, WCAG AA contrast in both themes.
- Text a person wrote, or that arrives through a link, is never put into HTML as markup.

## Look
The same warm dark and paper themes: tokens come from `web/styles.css` (`:root`), JetBrains Mono for the page, system sans for the rest. Coral to amber is focus, mint is rest, gold is over. Red only for deleting. The page is the hero; chrome is quiet. Motion is physical and short (150 to 250 ms), and only transform and opacity.

## Desktop
As the shipped app: sidebar (folds to a rail), the page, answers right-aligned, the run on its line, a chip in the top bar when that line is out of sight. All the shipped keys that a browser lets us have; where the browser keeps one (⌘T, ⌘N, ⌘W, ⌘1-9 in some), offer an alternative and show the one that works. ⌘K opens a palette of pages, lines and commands. In browsers with Document Picture-in-Picture, a mini timer that floats above other windows.

### The sidebar
The Mac app's (docs/PRODUCT.md, "Folders and the map"): folders first, pins on top, drag, jump, rename in place, undo. The rules are the core's (`packages/core/src/side.ts`), held to `web/app.js` by `packages/core/test/side.test.ts`, which makes the same random moves on both. `shell/side.ts` is what's chosen and open; `tree.tsx`, `side-keys.ts` and `side-drag.ts` are the wide window's list and come after the first load. What differs:
- **The jump box is ⇧⌘K.** A browser tab keeps ⌘T, so ⌘J is already "Go to the running line".
- **⌥⇧→ and ⌥⇧← move a row into the folder above, or out.** The Mac uses Tab, which on the web has to leave the list.
- **Move to… is in every row's menu**, so nothing needs a drag. On touch the menu also has Move up and Move down, and rows don't drag.
- **Phones and tablets** have the list in the Pages sheet: pins, then folders that fold in place, each row with its menu.
- **The question about older Macs** (`foldersOk`) is asked here too: an old Mac on the account loses pages put in folders from a browser just the same.
- **The map** (`shell/map.tsx`) is the Mac app's too. What it says and planning from it are `packages/core/src/map.ts`, held to `web/app.js` by `packages/core/test/map.test.ts`. It's in the shell's `ui.map`, not the address: the page is taken down under it and comes back with its scroll and caret (`setMap` in `shell.ts`). It needs a window wider than 780px.
- Not here: a width you can drag, so the map can't be opened by dragging the edge.

## Phone
A phone has no hover, no ⌘ and no menu bar, so three things are its own:
- **The thumb bar**, at the bottom: pages (left), the run or Start (middle, widest), new (right). It is the phone's menu bar, not the dock the owner removed: it doesn't exist on desktop. Tapping the run opens the **run sheet**: the menu bar panel's card at phone size (time, name, until, pause, +5, done, finish, end, what's next).
- **The key row**, above the keyboard while typing: outdent, indent, ✓, a number stepper for the line, `-`, subline, `?`, `#`, move up and down, done. It replaces the thumb bar while the keyboard is up, and follows it exactly.
- **Gestures on a line**: swipe right checks it off, swipe left shows Start, Plan for, Open. Long-press lifts it to drag. Drag on a number turns it like a dial. Each also has a button or key row equivalent.
- **The bullet opens its line** by a tap, as on a desktop; the chevron that folds a parent sits on the right, before the answer (docs/PRODUCT.md "Opening a line on a phone").

The answer column never squeezes text: durations and progress stay on the right; start times sit under the duration in small type; a long `?` answer goes on its own line below. Shortcut hints never show on touch.

## A phone that rings
A closed web app can't run a timer. In order: notifications while it's open; a screen wake lock in focus mode (setting); and Web Push from the server for when it's closed (brief 24), with encrypted text the server can't read. Say plainly in Settings what works on this device now. On iPhone, notifications need the app on the Home Screen: explain that at the moment someone starts their first timer, once, not on arrival.

## A second device in seconds
Typing a 52-character recovery key on a phone is where people would give up. "Add a device" on a signed-in device shows a QR code with the key; the new device signs in with Google and scans it in the app. The code opens nothing by itself: it also takes the Google sign-in. Shown only on request, hidden after a minute. On iPhone the installed app and Safari keep separate storage, so scan inside the app; typing or pasting the key always works.

## Coming from the old web app
Same address, same origin. First run imports `tempo.v2` (pages, settings, a running timer) and `dynadoro.sync` (session, keys, last agreed version) together, checks what it wrote, and leaves the old keys as a backup. `#p=` page links, `#p=L…` live links, `#p=V…` view-only links (shown at `#/view/…`, `shell/shared-view.tsx`) and `#auth=` returns keep working. The new service worker lives at the old one's address, so returning visitors get the new app.

## In the Mac app
Since 2.17 the Mac app is this app: `build.sh` puts it in `Resources/app`, served over `dynadoro-app://`, with `platform/mac.ts` in place of the browser's storage. `./build.sh --classic` bundles the old editor (`web/`) instead.

The two editors keep sync in different web storage, so the app hands it over in `sync.json`: whichever ran last wrote it. 2.16 and older wrote no such file, so the first launch of the new editor reads the old storage before its page loads (`OldSync`, `carryOldSync` in `main.swift`). Without that, updating would sign people out and lose track of edits not sent yet and of their live links. `sync-carried` in the data folder marks it done, so a later sign-out stays one. If the storage can't be read, the app opens anyway and tries again at the next launch. The old editor's before-sync backup is left where it is.

## Things to try
Someone new gets a short list: above Settings at a desk, a card under the page on a phone, where it teaches the swipes. `state/tried.ts` keeps it in localStorage `dynadoro.try`, in this browser only. It's made by the write that makes the first page, so anyone with pages saved (or moved in from the old app) never has it, and joining an account that has pages removes it. Words: `shell/try-list.tsx`, the same as the Mac app's (docs/ARCHITECTURE.md "Things to try"). A tablet has only the rail, so no list.

## Dates
As on the Mac (docs/PRODUCT.md "Dates"), from the same files (`web/dates/`). `shell/dates.ts` is the small part that's always here; the picker, Lay it out and Ahead come after the page. `editor/dates.ts` has the chips, the caret's rules and `!`. Another tab's or device's change redraws them through the core's `subscribe`. On a phone the key row has a `!`. Tests: `e2e/dates.spec.ts` (`SHOTS=dir` also takes pictures).

## Not in this version
Sign in with Apple; on-screen faces (removed). Menu bar styles and the pages folder are Mac-only (`platform/ui/mac-settings.tsx`), and billing UI is in Settings → Sync (`platform/ui/sync-settings.tsx`).
