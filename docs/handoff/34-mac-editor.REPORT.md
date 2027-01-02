# 34 · The new Mac editor: report

**In short:** the new editor is ready for you to try on your real pages. The lag is fixed, and so are ten other things, most of them found by reading it against the old editor. No test lost or changed any writing. Nothing is installed, pushed, deployed or released; the work is in local commits on `ux/mac-editor`.

**To try it, follow section 4.** The way back matters: use this branch's ordinary build, not the app you have now.

## 1. What was wrong

### The three you asked about

| | Finding |
|---|---|
| **Answers that lag** | Confirmed. The editor draws answers on an animation frame, and macOS gives a covered window none. So circles and `? left` stayed old until something else redrew the page. Now a covered window draws without waiting for a frame, and again as it comes forward |
| **Zoom 0.75 and a different `Today.md`** | Nothing in the code does this by itself. 0.75 is the old editor's smallest step, and the new one couldn't reach it from 1.2. It takes five ⌘− in the old editor. **My best guess, not proven:** the tryout typed a line like `- 20` while ⌘ was held, which would zoom out and garble the page. Both editors now use the same steps |
| **Launch time** | On a visible screen the new editor opens faster than the ordinary build: 0.44 s against 0.54 s (section 3) |

### Also found, and fixed

**In the new editor**
- **A line renamed in another app lost its pomodoros and folds.** They now follow it, as in the old editor.
- **Importing a page dropped its progress.**
- **The mini timer showed the whole page in a small window.** It now shows the timer.
- **Changes from the menu bar panel, or from another app, could wait before syncing.** They now go out like anything you type.
- **A running plan didn't notice edits made while it ran,** and a block that ended while the app was closed wasn't moved on at launch.
- **A page that couldn't be written last time waited for your next change.** It's now written at launch.
- **⌘G, ⇧⌘G and ⌘J did nothing or something else.** Map was gone from the View menu, as the new editor had no map then. It has one now (see question 2).
- **Someone new didn't get the first-day list.**

**In both editors**
- **Each editor kept its own copy of where sync had got to.** After a while in one, the other would start from an old point, which could bring back things you'd settled. Now the newest copy wins, and signing out in one signs out the other.
- **After a failed renewal, a fixed card could go unnoticed** for 10 minutes, or 12 hours during the three days' grace. Now it takes seconds. This is in `web/sync/client.js`, so the web app gets it at the next deploy.

**In testing itself:** a test copy of the app shares your app's id, so it cleared any notifications your own copy had waiting. My first launches, and every earlier run of `mac/bench-launch.sh`, did this. If you had a timer running this evening, a banner may have been missed; the sound wasn't affected. Test copies now leave notifications and the hotkey alone. The delete tests also left a few small `Allotment.md` files in your Trash.

## 2. What was tested

Real built apps on scratch folders with made-up pages, driven by a script.

| | Result |
|---|---|
| **Lag**, visible, hidden and brought back | Answers arrive with the text, in about half a second |
| **Pages**: type and quit at once, relaunch, undo, redo, new, rename, move to a folder, delete, undo the delete, relaunch | 12 of 12. Deleted files go to the Trash |
| **Timer**: start, notifications planned, panel, pause from the panel, a block ending, mini timer, settings, zoom, second launch | All passed |
| **Sync**: new editor, ordinary build and a third device, signed in through the `dynadoro://` link, edits everywhere while offline, second launch | 13 of 13. Every line on all three, once each |
| **New → old → new on the same pages, signed in**, with edits in each and from elsewhere | 11 of 11. Same words, same zoom |
| **Updating from 2.16** without a chosen folder | Pages are copied to `~/Dynadoro`. The old folder is left as it was |
| **Panel and a running plan**, signed in | 6 of 6. A pause or a line written in the panel reached the third device in about a second |
| **The repo's checks**, on the final code | Type checks, and every unit, sync, payment, push and Cloudflare test. The browser suite: 523 passed and 1 failed. The one that failed times each keystroke and failed with four parts running at once; alone it passes. 290 are skipped by design (desk-only tests on a phone and the like). The browser suite ran before the last app rebuild, on the same code |

**Not tested**
- **A real browser in the sync test.** The third device was the same sync code without a browser. The browser suite covers a browser against the same server.
- **Instant sync on a real Mac.** The local server here has no sockets, so the apps checked every few seconds instead. Sockets have their own tests.
- **⌃⌥Space and real banners.** I checked what would be scheduled, and opened the panel from the menu bar command. That code didn't change.
- **Clicks with a real mouse, and dragging in the sidebar.** The script clicked inside the page, so as not to take over your screen.
- **Your real pages, your real account, an Intel Mac, VoiceOver, and a long day's use.**

## 3. Launch

`mac/bench-launch.sh`, 20 sample pages, 6 launches each, medians:

| | Ordinary build | New editor |
|---|---|---|
| macOS hands over to the app | 163 ms | 165 ms |
| Page starts loading | 197 ms | 194 ms |
| Page loaded | 508 ms | 347 ms |
| **Window shows, screen in use** | **535 ms** | **442 ms** |
| **Window shows, screen not painting** | **1773 ms** | **416 ms** |

- **The 1 to 2 s from the tryout** was most likely the app waiting for a frame that a covered or locked window never paints. It gives up after 1.5 s, as the last row shows for the ordinary build. The new editor no longer waits.
- I didn't time the new editor before my changes, so I can't say how much they saved. First launches after an install are slower; these are the ones after.
- **250 ms isn't realistic.** About 165 ms goes before any of our code runs, and about 130 ms to starting WebKit. Only the last 100 ms or so is the editor.

## 4. Trying it on your pages

**Back up** (quit Dynadoro first with ⌘Q):

```sh
B=~/Library/"Application Support"/Tempo-backups/$(date +%Y%m%d-%H%M)-before-new-editor
mkdir -p "$B"
ditto ~/Library/"Application Support"/Tempo "$B/Tempo"
ditto ~/Documents/Dynadoro "$B/pages"
```

If Settings → Pages shows another folder, use that in the last line.

**Install:**

```sh
cd ~/Documents/Code/products/dynadoro-wt/mac-editor
./build.sh --install
```

**What to look at**
1. Your pages, folders, pins and zoom are as you left them, and Settings → Sync says it's synced.
2. Write for a while, then ⌘Q straight after a word. Open it again.
3. Change a page in another app with Dynadoro beside it, then with Dynadoro covered.
4. Run a plan: the banner, the panel (⌃⌥Space), the mini timer (⇧⌘M).
5. Change something on your phone or in the browser, and watch it arrive.
6. Anything that feels slower or different from the old one.

**The way back**, at any time:

```sh
cd ~/Documents/Code/products/dynadoro-wt/mac-editor
./build.sh --classic --install
```

Use this branch for that. The app you have now, and `main`, don't have the sync fix, so they'd start from an old point. What you wrote in the new editor is in your files and carries over.

## 5. Next Mac release

**Update, later on 2 Jan:** 2.17 makes the new editor the default, and carries the sign-in over from 2.16, which would otherwise have been lost. Tested with the published 2.16 updating itself, signed zip and all, on scratch homes: pages in Documents and in an iCloud Drive folder, signed in and out, a live link with and without an account, a line written offline just before, and old storage that couldn't be read the first time. The list below was written before that.

**Changed since 2.16 in the ordinary build**
- New installs keep pages in `~/Dynadoro`, not iCloud Drive. A folder you chose stays.
- Choosing a folder in iCloud or other cloud storage asks first.
- Sync runs on the new server. The app also keeps its sign-in in a file of its own.
- The failed renewal fix, and the sync fix for going between editors.

**Notes for 2.17**

> Dynadoro has a new editor, the same one as on the web. It uses the whole window. The sidebar's width is fixed now, so the map, every project at once, opens from View, Map or ⇧⌘\ and not by dragging the sidebar's edge.
>
> Pages now live in a Dynadoro folder in your home folder. If yours were in iCloud Drive or Documents without you choosing it, they're copied over and the old folder is left as it was. Edits made in the old folder after that aren't picked up. To keep another folder, choose it in Settings, Pages.
>
> If a sync payment fails, Dynadoro notices as soon as your card is fixed.

Not tested: real iCloud Drive, a real Intel Mac (the Intel half ran under Rosetta), and two Macs on one account with one still on 2.16.

**Check before releasing**
- [ ] Update a real 2.16 install with no chosen folder, once with pages in iCloud Drive and once in Documents. I tested Documents with made-up pages.
- [ ] Edits made in the old folder after updating aren't picked up. Are the notes enough?
- [ ] First launch, second launch, signed in and signed out.
- [ ] The update itself, from 2.16, with the signed zip.
- [ ] Two Macs on one account, while one is still on 2.16.
- [ ] Intel, from `--universal`.

## 6. Ringing when the app is closed

**It works on a local `wrangler dev`**, with a throwaway key: off without `PUSH_KEY`, on with one, two rings sent within 30 ms of their time, none after cancelling, and addresses that aren't push services refused.

**To turn it on:** make a key with `node server/push.mjs`, set it with `wrangler secret put PUSH_KEY`, and publish the privacy section in the same deploy. Then try one real phone with the app closed, which nobody has done on Cloudflare.

**Privacy section**, after "Signing in and sync" in `site/privacy.html`, with the date at the top changed:

> **Ringing when the app is closed**
>
> If you allow notifications in the web app, it tells our server when your next blocks end, so your phone can ring with the app closed. This works without an account. We can see those times and the address your browser gives us to reach it, and we delete both within a day. The words in the notification are encrypted on your device with a key we never receive. They reach you through your browser maker's push service (Google, Apple, Mozilla or Microsoft). You can turn this off in Settings, This device.

## 7. Payments

Both Mac editors against a pretend Polar: 9 of 9 each.
- The checkout opens in your browser. The app finds out by itself within about 20 s and says thank you.
- After a failed renewal it says sync has stopped and why, and offers Manage, not a second subscription.
- Once the card is fixed it carries on, with what you wrote meanwhile.

**Not tested:** the real Polar.

## 8. Things to try

**The smallest first version is already built:** the first-day list shipped after that report was written, in the Mac app and the web app.

**The smallest next one is the first-project list:** four lines, shown on a new person's first project once the first-day list is finished or put away. It needs its own saved ticks, four places that notice the thing was done (a split, a dot, planning a step, opening a line), and the same again in the other editor. I'd wait until you've picked an editor, so it's built once.

## 9. Questions for you

1. **Can I merge this into `main` once you've tried it?** I'd say yes either way, as the two sync fixes are for the ordinary build too.
2. **Do you use the map in the Mac app?** Answered 2 Jan: build it. The new editor has the map now, with the old one's numbers, filters and planning. Not carried over: opening it by dragging the sidebar's edge.
3. **Should the next release wait for the new editor?** I'd release the ordinary build first, so a problem can only come from one of the two.
