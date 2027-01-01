# 30 · Things to try: report

**In short:** build two lists, *first day* and *first project*. They teach what a new person is least likely to find, and a phone gets its own wording of the first. Put them in the sidebar above Settings, one at a time, only for people who are new. When dates ship, they bring the third list, and Ahead its own.

**Decided by the owner (1 Jan 2027):** the first-day list, in the sidebar above Settings, after trying the mockup. Ahead gets a list of its own.

**Built (1 Jan 2027, on `ux/try-list`, over 2.11):** the first-day list, in the Mac app and the web app. See "What was built" at the end. First project, dates and Ahead are not built.

Every list can be tried in `prototypes/try-list/` (`NOTES.md` says how to open it). **The words there are the current ones**: its Lists page edits them and copies the final lists for a build agent. Pictures from the first mockup: [first day](../../prototypes/try-list/day.png), [on a phone](../../prototypes/try-list/phone.png).

## 1. What teaches today

| | What a new person gets |
|---|---|
| **Mac app** | Two sample pages, *Today* and *Launch*, that show the format but don't say what to do. Start shows its key, ⌘↵ |
| **How this works** (`?` by the title) | Everything, in about 660 words and 900 px. It opens by itself only under an empty page, and the samples aren't empty |
| **Shortcuts** (⌘/) | About 60 rows. In the View and Help menus; the guide doesn't mention it |
| **Menu bar panel** | The same pages, and "⌃⌥Space opens this", which you only see once it's open |
| **Web app** | One page that explains itself ("Press Start and this one counts down"), better than the Mac's samples. A short guide. Quiet offers for notifications, installing and sync |
| **Phone** | That same page. Swipes are explained in one line of the guide, behind the page's ⋯ menu |
| **Launch page** | Real pages to edit, six keys, four phone gestures. People who come by Homebrew or a friend may never see it |
| **While you write** | `#` and `[[` suggest as you type, `first step?` and `split` appear when they matter |

**Likely never found:**
- **Dragging a number.** Only the launch page's phone section says it. Nothing in the app does.
- **⌃⌥Space**, so the menu bar half of the Mac app.
- **⌘D, finishing early.** People let the clock run out and miss the win.
- **⇧⌘T, planning a project step for today.** It joins the app's two jobs, and its button only shows on hover.
- **Opening a line as its own page.** A bullet doesn't look like a button.
- **Every swipe and hold on a phone.**

## 2. The places, ranked

Keys are the Mac's. The web app should print whichever key works in that browser (`keyFor`).

### 1. First day. Do this first
**Sets it off:** the first launch, with no pages from before. **Why first:** everyone passes through it, and it takes someone from reading a sample to running their own line.

| Words | Done when |
|---|---|
| Write something you'll do today, like `Reply to Sam - 10` | the page gains a line with a length, once you pause typing |
| With the caret on it, press ⌘↵ to start | a run starts |
| Check it off before its time is up: ⌘D | a win is counted |
| Press on a number and drag up or down | a drag changed a number |
| Close this window, then press ⌃⌥Space | the panel opens (Mac app only) |

**On a phone**, same list, other words: *Write a line, like Reply to Sam, then tap `- length`* · *Tap Start* · *Swipe a line right to check it off* · *Swipe a line left for more* · *Hold a number, then slide up or down*.

### 2. First project. Do this with it
**Sets it off:** the first visit to a project, once the first list is finished or put away. **Why:** it's the second half of the app, and the part that samples explain least.

| Words | Done when |
|---|---|
| Give a step more than 4, like `Build - 5`, then click `split` | a step gets a step under it |
| Click a dot to log a pomodoro | a dot is logged by hand |
| Plan a step for today: ⇧⌘T | a step lands on a list |
| Click the bullet beside a line to open it. ⌘[ comes back | a line is opened |

On a phone `split` is hidden, so: *Indent a line to make it a step of the one above*. Planning is *Swipe a step left, then Plan for*.

### 3. Dates, when they ship
**Sets it off:** the first `!` typed. People updating get the one-line offer (section 4). The prototype has nine items; I'd keep four here:
*Put the caret on a line, type `!`, then `wed`* · *Type `!by 20 jan` for a deadline* · *⇧↓ over a few lines, then `!`* · *Press on a date and drag up or down*.

Each is done when that change is kept. Leave out *Take what came due today*: it can only be done on a day when something is due, and its button is there then.

**Ahead, a list of its own.** Sets it off: the first visit to Ahead. It ships with Ahead, and the exact words wait for the view you pick (Days, Week or Runway), as each is dragged differently.

| Words, for now | Done when |
|---|---|
| Drag a step to another day | a drag changes its date |
| Drag a flag to another day (Runway only) | a drag moves a deadline |
| Lay out a whole project | the suggested days are kept. It starts on a project page, and Ahead shows the result |

### 4. Gestures, for someone who already has pages
**Sets it off:** the first visit on a phone by someone whose account already has pages. Three items: the two swipes and the held number. Same words and checks as the first-day list, so it costs little once that exists.

### 5. Folders
**Sets it off:** the eighth page, or the update that brings the new sidebar. Mac only for now.
*Jump to a page: ⌘J and a few letters* · *Make a folder: ⌥⌘N* · *Drag a page into it* · *Drag a page to the top to pin it*.
Useful, but people with many pages tend to look around for themselves.

### 6. A page that's getting long. Maybe never
Folding, hide done, moving lines, find. By then someone isn't new, so a list is more likely to be in the way.

## 3. Where not to

**These explain themselves:** `#` and `[[`, search, sharing, tags in the sidebar, sounds and looks (Settings previews them), *done?* on a line, bold and headings. Sync has its own offer. On the launch page, the caption under the demo already does this job.

**Not at these moments:**
- **During a run.** No list appears. One that's already open stays still, since its next item may be ⌘D.
- **Mid-sentence.** Nothing appears or ticks until you pause.
- **In focus mode.** The list is hidden.
- **Under an empty page.** The guide is already there.
- **For someone who has used it for months.** Never by itself.

## 4. How it should behave

| | Recommendation | Why |
|---|---|---|
| **How many** | One at a time. The next waits for its own moment | Two lists is a checklist |
| **Which pages** | Your real pages, no practice page. Clicking an item takes you to the place; it never does the action or writes for you | The text is yours. A practice page is one more thing to delete |
| **If the page is gone** | It goes to another page of that kind, or offers a new one | Samples get deleted early |
| **What ticks it** | The result, however you got there. On a phone, swipes and holds count only as gestures, as they're what's being taught | Same as your prototype |
| **Already done it?** | Ticks count before a list shows. With fewer than two left, it never shows | It doesn't teach what you know |
| **Finished** | The last tick shows, then the list is gone next time you open the app. No confetti, no count | That's for real work |
| **Putting it away** | ✕ on hover (always shown on a phone), with "It's under ? if you want it back." No timer | You chose an explicit Hide for starter tags for the same reason |
| **Getting it back** | *Things to try* at the top of the `?` guide, and in the Help menu. It gives the list for the page you're on | One place to look |
| **New person** | The list, open | |
| **Someone updating** | One line in the same spot, once: "New: dates. *Things to try*". ✕ or opening it ends it. Only for what that update brought | They didn't ask, so it's an offer |
| **Remembered** | Which lists were put away, and what's ticked. It syncs | You shouldn't be taught again on your second Mac |
| **Sidebar folded** | No list until it's open. It never opens the sidebar | |
| **Panel** | Never shows a list, but what you do there ticks | It's for glancing |
| **Phone** | A card at the foot of the page, after the text | There's no sidebar, and the thumb bar stays clear |

## 5. What it would take

**State.** One setting per list: `try.day`, `try.project`. A missing one means never offered, `0` means finished or put away, otherwise it holds the ticks. `try.on` marks a new person. Settings already sync, and older versions carry ones they don't know.

Two traps:
- **Don't put these in `DEFAULT_SETTINGS`** (`web/app.js:35`). Every existing user would become new. Set them only for a first launch with no page files (`web/app.js:1831`), and in `firstVisit()` on the web (`apps/web/src/platform/first.ts`).
- **Joining an account would spread them.** Someone with months of pages signs in on a new phone: the account's settings win, but the phone keeps its own `try.on` and sends it up at the next sync. So every device would think they're new. I confirmed the sending with the merge code alone (`web/sync/merge.js`), not with two devices. The first join (`web/sync/client.js:201`) has to clear them on the device.

**Mac app, where each tick is known** (`web/app.js`):

| | |
|---|---|
| Wrote a line | `onDocText` `:1146`, after a pause |
| Started, finished early | `afterStart` `:2461`, `winTally` `:2790` |
| Dragged a number | `endDial` `:4720`, if it moved |
| Panel opened | `popShown` `:3110` |
| Split, dot | `splitTask` `:4750` (and indenting), the click at `:6913` |
| Planned, opened a line | `planFor` `:2142`, `openLine` `:4132` |
| Folders, pins (later) | `sideOp` `:5533`, `setPins` `:5586` |

Another device's changes don't go through these, so they won't tick anything. The list is drawn above `.side-foot` (`web/index.html:59`), with a row in `guideHTML` (`:5112`) and one in the Help menu (`mac/main.swift:397`).

**Web app.** Most ticks come from `told()` (`apps/web/src/shell/shell.ts:142`), which hears nearly every command. Three don't: typing (`editor/controller.ts:152`), the number drag (`editor/dial.ts:40`) and the left swipe (`editor/gestures.ts:135`). It's drawn after `Backlinks` on a phone (`shell/page.tsx:63`) and above Settings in the sidebar (`shell/sidebar.tsx:77`).

**Size (estimates).** Mac: about 120 lines of JavaScript, 20 of CSS, a few of Swift. Web: about the same again, loaded after the page so the first load barely grows. `packages/core` doesn't change, as no parser or timer rule does.

**Smallest first version:** the first-day list, Mac app only, new people only, with ✕ and the way back under `?`. About 80 lines. Then first project, then the web app and phone.

## 6. Questions for you

1. ~~Is the sidebar the right place?~~ **Yes** (owner, 1 Jan 2027).
2. **Should a new person see it open, or as one line to click?** Open. The people who need it most won't click.
3. **Should people who already use Dynadoro hear about the first two lists?** No. They can find them under `?`.
4. **Should the Mac's first page become the web app's?** Yes, separately. It explains itself, and the list then only has to cover what a page can't say. *Launch* should stay, as the project list uses it.
5. **Should the `?` guide get shorter once lists exist?** Yes, later. Drop what the lists teach and link to ⌘/.

## Tried, and not
- **Tried:** the Mac app's page and the panel in a browser with their samples, the public web app at desk and phone sizes (it may be older than `main`), and your dates prototype. In the mockup, writing a line, starting, finishing early, `split`, a dot and opening a line all ticked from doing them.
- **Tried in the full prototype:** every item in every list ticks from doing it, except opening the menu bar panel, which a browser can't do. Edited words reach the experiences.
- **Not tried:** the panel item, the installed Mac app, a real phone (the phone page is a stand-in, driven with a mouse), VoiceOver. What a new person "never finds" is my reading of the app, not watched people.
- The phone picture is drawn by hand, not the web app.
- The browser tool that clicks around refuses pages on this Mac, so I used its one-shot commands. The entry for this project in `~/.claude.json` lacks `--allow-private-networks`, which your global one has.

## What was built: the first-day list

**Where:** above Settings in the Mac app and the web app, and a card under the page on a phone, with the phone wording. ✕ puts it away; it comes back from the `?` guide (Mac) or *How this works* (web).

**Who never sees it:**

| | |
|---|---|
| An updated Mac, or a web visitor with pages | The list only exists if a first launch made it. Nothing adds it later |
| A new Mac on the same pages folder | The folder has page files, so it isn't a first launch. Also if the folder can't be read, or files are still downloading |
| A second device that signs in | It goes as the device joins the account, or as soon as the account asks for a recovery key |

**One gap:** a second device looks new until it signs in or its pages arrive, so the list shows until then. Nothing on the device can tell the difference.

**Saved fields.** Section 5 suggested settings that sync. I didn't do that: it's what made the second-device trap. Instead each device keeps its own: `tryDay` at the top level of the Mac's `state.json`, and `dynadoro.try` in localStorage on the web. Neither goes to the account. I ran 2.11 on a state with `tryDay`: it keeps the field, shows nothing and doesn't send it. No migration is needed, as a missing field means no list. The cost: ticks don't follow you to another device.

**Different from the report**
- Someone who never had the list has no *Things to try* under `?` either, as the lead asked that they never see it.
- Not in the Mac's Help menu: no Swift changed.
- A tablet, or a desk window under 1080px, has only the web sidebar's rail, so no list.
- The words go by mouse or finger, not width: a narrow window on a desk keeps the keys.

**Shared code touched:** `web/sync/client.js` has one optional callback, `joined`. `sidebar.tsx` has one line and its import.

**Tested:** the Mac page run headless as if inside its shell (`packages/core/test/try.test.ts`), the web logic, joining through the real sync server, and the browser suite at desk and phone size. The guards were broken on purpose to see those tests fail. The web app's first load is 273.6 KB of JavaScript (the limit is 280).

**Not tested:** the built Mac app, so the real ⌃⌥Space panel, WebKit, and two real Macs on one iCloud folder; a real phone; Safari; VoiceOver; the light theme by eye. `./build.sh` wasn't run.
