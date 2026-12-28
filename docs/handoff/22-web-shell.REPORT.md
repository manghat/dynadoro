# 22 · Web shell: report

Everything around the page is built and works, on the real core, timer, editor and platform. The stand-in is gone.

## Good to know
- **The browser tests use the platform's hook**: open with `?test`, then `window.DynadoroTest` (`TestHook` in `src/platform/index.ts`). A first visit has one page, so the tests add Launch themselves.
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
- **Addresses use the hash** (`#/p/…`). Line names, tags and searches are people's words; in a path or query a reload would send them to the server. The lead agreed. The place is read from the hash alone, so anything after `?` in the address can't break a zoom or a search.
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
- **Settings stays at the section you asked for** while the platform's rows arrive, until you scroll, tap or press a key.
- **The sync warning never shows the server's own words.** It says your pages are safe; the server's text is in Settings, under Sync.
- **A note that says "this page" goes when you leave the page** (`page` in `Say`). If the page is still opening, the note waits for it. If you left before a live link was ready, the note names the page instead (`away`). **An offer waits** until no note is up.
- **The thumb bar is away whenever the editor's key row is up.** The shell looks for the row itself, so the two can't disagree.
- **A link opened while the app is running** is caught on `popstate` in `main.tsx`, before the router sees it. On `hashchange` it was too late: the router had already put the old address back, and the link was lost.
- Removed from `packages/ui`: unused scaffold components, and class-variance-authority, tw-animate-css, lucide-react (it stays in `apps/web`) and @tailwindcss/postcss. Nothing was added.

## Tested
- `bun run test`, `check-types` and `lint` pass. 10 unit tests: keys, addresses, the first page, merging classes.
- `e2e/shell.spec.ts` passes in Chromium (desktop, phone, tablet) and WebKit (desktop, iPhone), with the real platform: at 898e9f2 (with `web-next` a4ca3b6), 186 passed on the dev server and 186 on the real build. `platform-app.spec.ts` last ran with it at 1670450, and passed. The service worker is off in it. It covers Start on a first visit, Back, Forward, reload, typed and dead addresses, scroll and caret coming back, zoom, renaming a line from its heading, delete and undo, theme, ending, answering "done?" from another page, the keyboard, sideways scroll and 44px targets on a phone, Reduce Motion on the pages sheet, dropped and imported files, an address into a Settings section, the trouble strip, changes from another device, Back over open things and deleted pages, typing before or without a late chunk, the caret coming back after ⌘K, the shortcuts and Plan for are opened and closed again and again, and that a search is never in a request. The flick that closes a sheet is tested in Chromium only.
- Three tests added after that, with no change to the app: a copied page, a return from sign-in (with the test server's pretend Google) and a link that doesn't open, each followed while the app is running. They pass on the dev server on all five setups, 15 of 15; not run on the real build. Nothing is lost in any of them. The full `shell.spec` wasn't run again.
- Contrast of every text colour on 8 backgrounds, both themes: lowest 4.56.
- Screenshots at 390, 820 and 1440 wide, in dark and light, though not every surface in both.
- The mini timer opens, shows the run and pauses it, in headless Chromium.
- **First load: 279.5 KB of gzipped JS, 0.5 KB under the 280 KB limit,** at 898e9f2 with push in; the main chunk is 272.2 of it. Trial builds, made without the platform when it was 261.6 and 268.8: loading the editor after first paint made it 154.9 and 162.4; the finish animation, about 1 KB less.
- The new `cn` was run beside the old one through the shell's browser tests on all five setups, with no difference in any class.

## Not tested
- A real Google sign-in, and a signed-in account in daily use, with this shell. Live links are tested for sharing, stopping, opening and their notes, not for two people editing.
- Android's own Back button. The tests use the browser's Back and a pretend `CloseWatcher`.
- A real phone: safe areas, the keyboard pushing the search field up, buzzes, how sheets feel.
- A screen reader. Reduce Motion anywhere but the pages sheet.
- Firefox and Windows. The mini timer's look at its real size.
- How a real offer looks on screen.

## Known limits
- A zoom arriving from another device while you're typing in the page's name takes the focus: the heading replaces that field.
- Two tabs on the same page share its zoom, so they can't show two views of it. It's on the lead's list for the owner.

## Left for later
- A link that doesn't open, followed while the app is running, keeps you on your page and shows its note, but leaves an extra step in the history that shows the same page. So the next Back can seem to do nothing, and the top bar's Forward can name a page the browser has let go of. By the code, a return from sign-in in a running app leaves the same kind of step when it lands on a place other than the page you were on; that wasn't checked. Likely fix, never run in a browser: in `main.tsx`, step back off the link's entry before the router sees it, then follow the link, and drop the shell's names for what was ahead.
- `push.test.ts` "Start sends the ends, sealed; pause takes them back; resume and +5 send new ones" failed once here, with that draft fix in the tree, and passed when run again without it. The cause isn't known.

## Open questions
None. The owner raised the first-load limit to 280 KB, so the editor stays in the first load.
