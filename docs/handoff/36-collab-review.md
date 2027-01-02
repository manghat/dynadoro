# Claude's review of the collab branch

## Step 1 (fa0f8d5)
Good: pushed words go through `syncRoom`'s own merge; the alarm is right, since `alarm()` looks at `used_at` and moves itself. Please fix these, each with a test that fails first.

1. **A viewer can be left on old words** (`shared-view.tsx`). With the socket up there's no polling, and `look` does nothing while busy or hidden, so these are lost for good:
   - `hello` or `ver` arriving during the first `look`, for a version newer than what it gets;
   - a reconnect in a hidden tab: `hello` is skipped, and coming back skips too, because `wsConnected` is true;
   - a `look` that fails while the socket is up stays "offline".
   Remember the newest version heard of and look again after a busy one. Coming back to the tab, or online, always looks once. Keep a slow look (2 min, as `syncEvery` has for hidden) for a socket that's dead but hasn't noticed, as after a phone sleeps.
2. **`syncRoom` can give up with words unsent** (`web/sync/client.js`). `p.version <= room.version && !direct && !st.sent` returns, but `direct` is also false on a second try after a 409, and when there's no base. Return early only if the page has nothing to send; otherwise drop `p` and go on to the GET.
3. **Pushed words that don't open** stay in `pushed`, and every round throws on them. Drop them and do a GET. The same in `readRoom`.
4. **Forget `pushed`** for a room when its link ends or the person signs out.
5. Test with the real client: versions out of order, one skipped, and `ver` arriving between this device's PUT and its answer (its own echo), in the random suite with pushes on. Nothing doubled, nothing lost.

## Steps 2 and 3 (033ae94, 5f033b8, 0ccb9f7)
The step 1 fixes are good, and the pills and line mark look right. Fix these, each with a test that fails first. 1 and 2 block release.

1. **Two of a person's devices fight over the id for ever.** `st.person = { ...personIdsIn(theirs), ...st.person }` lets each device keep its own. I ran it: two devices on one account, already sharing a page, each with an id of its own (what happens when both update from 2.18). The vault's version went 3, 4, 5 … 18 in 8 rounds with nobody typing, and the person is in the roster twice. With `ver` on the socket that loops in real time. Every device must settle on one by a rule that doesn't depend on who asks: the account's wins, and for two made at once, the smaller. The one given up gets a tombstone. Test: both ids stay equal, one name in the roster, and **the vault and room versions stop changing** after a few rounds. Add that "nothing changes when nobody types" check to the random suite too, for the account and the room, with old clients in it.
2. **People who've gone still show as here.** A socket stays open for every shared page, seen or not, so `left` comes only when the app quits. Opening another page, hiding the tab, or closing the Mac window leaves your pill and mark up. Send one last `here` with `away: true` (encrypted like the rest) to the old room on a page change and on hiding; take the person off on getting it. Coming back sends again even if the line is the same. Bells will rely on this.
3. **You see yourself** when your other device is on the page. Leave out your own `personId`, and show one pill for a person with two devices.
4. **Shared-line writes drop `people`.** The owner's side of a line's room (`send.page` with `past`, near the `seal`s for lines) writes without it, so the other person's app puts it back with another write after every edit. Carry what was read.
5. `person.<room>` stays in the account after a link ends. Take it out, safely with an older app in use, as `link.<id>` does with `0`.
6. An `updatedAt` far in the future pins a name for ever. Treat anything over a day ahead of now as now.
7. `hasUnsent` now calls `shared(host.page(id))` on every try; on a later try the page may have been deleted during the wait. Check it, and test deleting a page mid-sync.

Then say "Steps 1 to 3 ready for review" again.

## After 5d07d0a
Points 2 to 7 are fixed. **Point 1 still loops, in half the cases, and blocks release.** With the account having no id yet and two devices that each made one: if the first to write has the smaller id it settles; if it has the larger one, the vault goes 3, 4, 5 … 18 as before. Each device's own base holds its own id, so "the account's existing id wins" means a different id to each.

Use one rule that looks at nothing but the two ids: **the smaller always wins**, however they arose. Drop the `bp` part. Test both orders, three devices, and one that was offline throughout; ids equal, one name in the roster, vault and room versions still after a few rounds.

Then go straight on to **step 4, mentions**, as `36-collab-2.md` says. Commit the fix by itself first, so steps 1 to 3 can go out without step 4. I'm checking the one-off `STORE=edge` failure myself.

## Step 4 (after 7b3e188)
The id fix in 7b3e188 settles in both orders. Parsing, keys, chips, suggestions and the sidebar mark are good. Fix these, each with a test that fails first:

1. **Clicking a mention's notification opens the timer, not the page.** `device.notify` sends `data: { go: "page", docId }`, but `notificationclick` in `sw.ts` never reads `data`: it always posts `go-to-run`, or opens `?run` when the app is closed. Read it: post `{ go: "page", docId }` to an open window; with none open, open the app on that page. The timer's own notifications must behave as now.
2. **The Mac app shows no mention.** `mac.ts` uses the web `Notification`, which WKWebView doesn't have, so it silently does nothing, and the spec promises a local notification. Send it to `main.swift` through the existing bridge and show it with `UNUserNotificationCenter`, with identifier `tempo.mention.<room>`. Clicking opens that page. Two traps: `scheduleNotifications` calls `removeAllPendingNotificationRequests`, so deliver with no trigger; and `didReceive` sends everything but updates to `menuShow()`. `willPresent` hides banners while the window is key, though the mention may be on another page: show it then. Honour `scratch` as the timer does (trace, don't post).
3. **Your own words can ring you.** `onSyncedText` can't tell who wrote a line, so typing your own `@name` on your phone notifies your Mac. If the text came from your account's vault and not from the room, or there's no cheap way to know, say which in the report; don't add a field to the synced data for it.

**Seed 32676 on `STORE=edge`:** not a passing flake, and not ours. With a small random delay on each request, the same seed fails on `main` (df93458) too, 4 of 24, "both sides have the same", with a 2.10 app present. I saw it on 7b3e188 as well, 1 of 12. It's an old fault with 2.10/2.12 on a shared line. Leave it, and write that in the report instead of "transient Wrangler flake".

Two steps that differ only by who's mentioned ("Call @sam", "Call @alex") now share one key and so one progress count. That's what the spec says and it matches two lines both called "Call"; put it under open questions for the owner.

Commit these by themselves, then go straight on to **step 5, bells**, as `36-collab-2.md` says: off unless `BELLS` is `on`. Nothing is to be deployed by you, to the test server or the live one.
