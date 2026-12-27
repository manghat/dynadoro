# 22 · Web shell: report

Everything around the page is built and works, on the real core, timer included, with a stand-in editor and platform.

## To merge it
- **Swap the stand-ins** in `apps/web/src/main.tsx`: import `Ledger` from `src/editor` and `createPlatform` from `src/platform`, then delete `src/shell/standin/` (its `tokens.css` is a copy of the editor's colours).
- **`bun.lock`** is the lead's to update in `web-next`: I removed four dependencies from `packages/ui`.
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
- **⌘T** goes to the question first, then the running line, as PRODUCT.md says.
- **⌘K** opens the palette unless words are selected or the caret is in a link; then the editor uses it.
- **Menus and sheets load just after first paint.** Pressed earlier, a menu opens when it arrives.
- **Some shipped greys are stronger.** Light `--muted` and both `--faint`s failed AA. The old faint is now `--ghost`, for marks that aren't words.
- **The core does all "press again to confirm"**; the shell only shows it.
- Removed from `packages/ui`: unused scaffold components, and class-variance-authority, tw-animate-css, lucide-react (it stays in `apps/web`) and @tailwindcss/postcss. Nothing was added.

## Tested
- `bun run test`, `check-types` and `lint` pass. 9 unit tests: keys, addresses, the first page.
- `e2e/shell.spec.ts` passes in Chromium (desktop, phone, tablet) and WebKit (desktop, iPhone). It covers Start on a first visit, Back, Forward, reload, typed and dead addresses, scroll and caret coming back, zoom, renaming a line from its heading, delete and undo, theme, ending, answering "done?" from another page, the keyboard, sideways scroll and 44px targets on a phone, Reduce Motion on the pages sheet, dropped files, and that a search is never in a request. The flick that closes a sheet is tested in Chromium only.
- Contrast of every text colour on 8 backgrounds, both themes: lowest 4.56.
- Screenshots at 390, 820 and 1440 wide, in dark and light, though not every surface in both.
- The mini timer opens, shows the run and pauses it, in headless Chromium.
- First load is about 164 KB of gzipped JS **without the editor, sync or the real timer** (measured before the timer went in). The 250 KB budget will be tight once CodeMirror is in.

## Not tested
- The real editor and platform with this shell. Three things in `ports.ts` wait for the editor to use them: `onGoTo` ("today 9:00" opens that exact line), `onUp` (↑ on the first row goes into the zoomed heading) and `focusAsk` (⌘T puts the keys on the answers). Until `focusAsk` is there, ⌘T goes to the question's line and lights it.
- A real phone: safe areas, the keyboard pushing the search field up, buzzes, how sheets feel.
- A screen reader. Reduce Motion anywhere but the pages sheet.
- Firefox and Windows. The mini timer's look at its real size.
- The Import button, the offers, and scroll and caret with the real editor (the test uses the stand-in).

## Open questions
1. If the budget is missed: `cn` (class merging) is 10 KB gzipped, and could go with some rewriting here.
