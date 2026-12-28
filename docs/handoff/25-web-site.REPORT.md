# 25 · Site: report

The front page is now about Dynadoro everywhere: open it in a browser, put it on your phone, or get the Mac app. It's on `wn-site`, not pushed or deployed. The page was last changed in 52bce27, which has `try-shell-editor` at 345597b merged in.

## What's built
- **The page** (`site/index.html`, `site.css`, `site.js`). Open Dynadoro is the main action. Under 640px the second button is about installing it on the phone, and an iPhone or Android phone sees only its own steps. Dark and paper follow the system.
- **Two live pages** (`site/demo.ts`), on `packages/core`. 45 KB gzipped, fetched after the page has loaded and only when one is within 200px of the screen. On a wide window the first is that close from the start, so there it loads straight after the page.
- **Pictures** (`site/shots/`), taken by `site/shots.mjs` from the built app in both themes, with made-up names. It stops if the sample line isn't running.
- **`site/serve.mjs`** serves `site/` much as Vercel does. How to build and look at it is in the README.
- `/privacy` has the new styles; its words and date are untouched. `/install.sh` is unchanged.

## Changed outside `site/`
- `vercel.json`: `buildCommand` also builds the demo. Agreed with the lead.
- `tests/markdown.test.mjs`: reads the page's examples from `site/index.html`, and fails if there are none. Agreed with the lead.
- `README.md`, "Launch page": how to build it.

## Decisions, and why
- **`site/demo.js` is out of git and built at deploy**, so it can't drift. Without it the pages are plain text and Start isn't shown.
- **The font and sounds are the app's** (`/app/fonts`, `/app/sounds`). `site/sounds/` was identical and is gone. The font's licence is at `/app/fonts/JetBrainsMono-OFL.txt`.
- **The demo's clock runs 60 times too fast while a block runs**, and says so.
- **"Open this page in the app"** uses the app's own page link (`#p=`), so it adds a page.

## Each claim, and where it's true
"Tried" means a check of this page did it. The rest I read in the code or docs.

| On the page | Where it's true |
|---|---|
| Answers each line with when it starts, counts down on the line | `core.rows()`; tried in the live page |
| Chimes when it's time for the next | `platform/clock.ts`, `sound.ts`. Not "starts the next": `startNext: "ask"` is the default (`core/src/state.ts:13`) |
| No account needed; sync and live links are optional | WEBAPP.md, decision 7 |
| Its own icon and window | the manifest in `apps/web/vite.config.ts` |
| Opens again with no connection | `platform/sw.ts:13`; `platform-app.spec.ts` (platform report) |
| Plain text, kept on your device; Export all as Markdown | `platform/files.ts:40`; Settings |
| Timer at the bottom, keys above the keyboard | `shell/phone.tsx:18`, `editor/KeyRow.tsx` |
| Keep it on screen to hear a block end | Settings says the chime needs the screen on, on a phone (`device-settings.tsx`) |
| Swipe right checks; left offers Start, Plan for, Open | `editor/Ledger.tsx:121-125`, `gestures.ts` |
| Hold a line to move it; hold a number, then slide | `editor/gestures.ts:102-109` |
| iPhone: notifications only from the Home Screen | `platform/device.ts` (`needs-install`) |
| iPhone: the Home Screen app keeps its own pages | WEBAPP.md, "A second device in seconds"; `device-settings.tsx` |
| Android: your pages come along | **How Chrome works, not tried.** An installed app shares the browser's storage |
| Minutes in a plan, pomodoros in a project, 25 minutes unless changed | PRODUCT.md, "Syntax rules"; `shell/settings.tsx:50` |
| A dash and a number make something to do; `1.5h` `20m` `2p` | `core/src/text.ts:20-21` |
| Parents add up; spare; over in gold | `core/src/rows.ts:99`; seen in the live page |
| `? left`, finish, focus, breaks, next, days, done | `core/src/answers.ts`. Finish, focus and breaks suit a plan, days a project |
| Tags and links | PRODUCT.md, "Tags and links" |
| Google sign-in; pages, settings and timer in step | SYNC.md, "What syncs" |
| Pause on your phone and your Mac follows | SYNC.md. It follows at its next check: up to 30 seconds, or 2 minutes with the Mac's window hidden and nothing running |
| Encrypted before it's sent, with a key we never get | `web/sync/client.js:32-37`; SYNC.md, "Encryption" |
| Live links need no account; anyone with one can edit | `server/server.mjs:150-155`; `shell/items.tsx:9-10` |
| Recovery key: scan or type; losing it and every device loses the synced copy | `sync-settings.tsx:70`; SYNC.md, "Encryption" |
| We see your email, account ID, size and times, never the words | `site/privacy.html`, "Signing in and sync" |
| The browser's encryption code comes from us | SYNC.md, "Encryption", last point |
| All public; run your own server; MIT | `server/README.md`; `LICENSE` |
| Focus falls and settles, break rises and opens; four sounds or none | `mac/make-sounds.mjs:4-5`; `shell/settings.tsx:15` |
| The six keys | `shell/keys.ts`; ⌘. in `editor/commands.ts:212` |
| Menu bar: clock, pie, moon, words, or nothing | `mac/main.swift:895-903`; PRODUCT.md, "Hidden" |
| ⌃⌥Space panel; ⇧⌘M floating timer | `mac/main.swift:431`, `:587`; PRODUCT.md |
| Markdown files in a folder you choose; edits elsewhere show up | `mac/main.swift:1682`; PRODUCT.md, "Pages as Markdown files" |
| macOS 13 or later; the three ways to install | `mac/Info.plist:34`; README, "Install". Not tried |

## Tested
On 52bce27:
- **The whole `buildCommand` from a clean copy** (`git archive`, frozen install): `site/demo.js` and `site/app/` are both there, with the font and its licence.
- **390, 820 and 1440 wide, dark and light, Chromium and WebKit**, plus 320 in dark: no sideways scroll, no script errors, nothing asked of another site. I looked at a selection of the captures, not every one. The only failed request is the app asking for `/api/config`, since the preview has no server.
- **The live pages at those four widths, in both browsers**: start, time's up, done and typing; no answer sits on a line's words at rest, running or asking.
- **Without the demo, font and sounds** (Chromium, phone, dark): the pages read whole, Start is hidden, and a sound button goes back to unpressed. Without JavaScript the links work.
- **"Open this page in the app" with two pages already there**: both unchanged, one page added each time, an edited page as edited (Chromium).
- **Typing in the live page, processor slowed 6 times**: 4 ms a key, 5 at the 95th percentile, 9 at worst. That's my script and layout, not paint.
- `/privacy`, `/install.sh`, `/app`, `/favicon.png` and `/icon.png` answer.
- `bun run test` and `check-types` with the cache off: web 96, sync 107, core 40, all passing. `lint` is clean. `tests/markdown.test.mjs`: 269 checks.

## Not tested
- A real phone, so none of the install steps. The page doesn't say otherwise.
- The site on Vercel, the install commands, Firefox, Windows, a screen reader.
- The page on a slow network. A phone gets about 80 KB before pictures, uncompressed.
- The app itself (its browser tests): that's the lead's run.

## Known limits
- In the live page on a phone, dots and small buttons look small; the area you can hit is larger, but some is under 44px.
- On a phone the live page leaves out start times and the "+10 min" and "later" answers. The app has them.
- In the live page Tab leaves the page, so it can't trap the keyboard. In the app it indents.

## Open questions
1. **When push is switched on**, two lines need another look: "Without them, what you write in the browser stays there" (a notification's words would then pass through our server, encrypted) and "Keep Dynadoro on screen while a block runs".
2. `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/PRODUCT.md` and `docs/MODES.md` still say the demo is a hand-made copy of the parser. They're outside this brief. Who updates them?
