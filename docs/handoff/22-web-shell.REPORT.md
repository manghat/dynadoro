# 22 · Web shell: report

Everything around the page is built and works, on the real core, timer and editor, with a stand-in platform.

## To merge it
- **Swap the last stand-in** in `apps/web/src/main.tsx`: import `createPlatform` from `src/platform`, then delete `src/shell/standin/`. The browser tests read and change pages through the stand-in (`sessionStorage.standin`, `window.standin`), so they need another way in then.
- **`bun.lock`** is the lead's to update in `web-next`: I removed five dependencies from `packages/ui`, `cn` the latest.
- `FIRST_PAGE` is in `src/shell/first-page.ts`. The platform writes it on a first visit.

## What's built
- **`packages/ui`**: the shipped tokens as one Tailwind theme (dark, paper, follow system, tag colours), and Button, Ring, Sheet, Menu, settings rows and a slider.
- **Places** (`shell.ts`, `places.ts`, `routes/`): page, zoomed page, tag, search, settings and its sections. Back, Forward, scroll and caret come back. `/new` and `/start` are for the installed app's shortcuts.
- **Desktop and tablet**: sidebar and rail, header with total and Start, run chip, View, Share and More menus, find on page and on every page, tag view, linked-from, guide, shortcuts list, ⌘K, plan for, settings, focus mode, undo.
- **Phone**: thumb bar, and run, pages and page sheets that follow the finger. Settings is a full page.
- **Ends**: a tick and a small buzz for a step, the branch's name for a branch, paper once for a whole plan or project, and how the run went under the page.
- **"Done?" away from its line**: in the top bar, the phone's timer pill and sheet, and the mini timer, with its answers.
- **Trouble**: a strip when the browser is full or keeps nothing, when sync is locked, or when it fails. One quiet offer at a time.
- **Mini timer** where Document Picture-in-Picture exists. Markdown and text files dropped on the window become pages.

## Decisions, and why
- **Addresses use the hash** (`#/p/…`). Line names, tags and searches are people's words; in a path or query a reload would send them to the server. The lead agreed.
- **Browser-reserved keys have a second key**, and the one that works is the one shown: ⌘J running line, ⇧⌘D plan for, ⌥⌘N new plan, ⌥⇧⌘N new project, ⌃1 to ⌃9 pages.
- **The zoomed heading is the line,** as shipped: writing in it renames the line and you stay on it. An empty name isn't written. It shows the line as written, tag and number included, without the shipped app's colours.
- **Back closes what's open** over the page (sheets, the palette, the shortcuts, menus) before it goes anywhere. On Android browsers without `CloseWatcher`, opening something at the very first place adds one spare step to the history.
- **A page deleted on another device** makes way for another, with a note. **A zoom from another device** is followed without adding a step to the history.
- **⌘T** goes to the question first, then the running line, as PRODUCT.md says.
- **⌘K** opens the palette unless words are selected or the caret is in a link; then the editor uses it.
- **Menus, sheets and the palette load just after first paint.** Asked for earlier, they open when they arrive. Until then a small field or an empty layer has the keyboard, so nothing typed lands in the page; what's typed after ⌘K goes into the palette. If the code can't be fetched, focus goes back and a note says so.
- **What had the keyboard gets it back every time something closes**, however it's closed. `Once` notes it as each thing opens, before the palette's own `autoFocus`. A dialog takes the keyboard a frame after it's drawn, so the page ignores letters until then.
- **Letters go nowhere once focus leaves the page.** Safari writes at the selection even without focus, so the selection is dropped with the focus and the editor puts it back.
- **A page you deleted** is stepped over by the top bar's arrows; the browser's own Back moves on to another page.
- **Our own `cn`** (`packages/ui/src/lib/utils.ts`) replaces the package. It only knows the kinds of class that get overridden here. A new kind has to be added to `sets()`, or both classes stay and Tailwind's order decides.
- **Some shipped greys are stronger.** Light `--muted` and both `--faint`s failed AA. The old faint is now `--ghost`, for marks that aren't words.
- **The core does all "press again to confirm"**; the shell only shows it.
- Removed from `packages/ui`: unused scaffold components, and class-variance-authority, tw-animate-css, lucide-react (it stays in `apps/web`) and @tailwindcss/postcss. Nothing was added.

## Tested
- `bun run test`, `check-types` and `lint` pass. 10 unit tests: keys, addresses, the first page, merging classes.
- `e2e/shell.spec.ts` passes in Chromium (desktop, phone, tablet) and WebKit (desktop, iPhone), on the dev server and on the real build (`E2E_BUILD=1`), 149 passed on each. The service worker is off in it. It covers Start on a first visit, Back, Forward, reload, typed and dead addresses, scroll and caret coming back, zoom, renaming a line from its heading, delete and undo, theme, ending, answering "done?" from another page, the keyboard, sideways scroll and 44px targets on a phone, Reduce Motion on the pages sheet, dropped files, changes from another device, Back over open things and deleted pages, typing before or without a late chunk, the caret coming back after ⌘K, the shortcuts and Plan for are opened and closed again and again, and that a search is never in a request. The flick that closes a sheet is tested in Chromium only.
- Contrast of every text colour on 8 backgrounds, both themes: lowest 4.56.
- Screenshots at 390, 820 and 1440 wide, in dark and light, though not every surface in both.
- The mini timer opens, shows the run and pauses it, in headless Chromium.
- **First load: main chunk 255.8 KB of gzipped JS, 5.8 KB over the 250 KB budget;** 263.1 KB with the page's own small chunks. The platform isn't in it. Trial builds, made when it was 261.6 and 268.8: loading the editor after first paint made it 154.9 and 162.4; the finish animation, about 1 KB less.
- The new `cn` was run beside the old one through the shell's browser tests on all five setups, with no difference in any class.

## Not tested
- The real platform with this shell.
- Android's own Back button. The tests use the browser's Back and a pretend `CloseWatcher`.
- A real phone: safe areas, the keyboard pushing the search field up, buzzes, how sheets feel.
- A screen reader. Reduce Motion anywhere but the pages sheet.
- Firefox and Windows. The mini timer's look at its real size.
- The Import button, and the offers.

## Known limits
- A zoom arriving from another device while you're typing in the page's name takes the focus: the heading replaces that field.

## Open questions
1. The budget. Loading the editor after first paint is the only split found that gets under 250 KB, and it needs something to show and to hold typing until the editor arrives.
