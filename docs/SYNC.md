# Sync, accounts and live links

Agreed with the owner, Dec 2026. See "State of the build" at the end.

## Decided
- **Local-first.** Every feature works offline with no account, as it does today. Sync sits on top.
- **Live links** need no account: the link is the key.
- **Accounts** are for keeping your own devices (Mac, web) in step. Google sign-in first, Apple later.
- **Everything syncs** between your devices.
- **End-to-end encrypted.** The server stores what it can't read.

## Hosting and money
The repo stays public, server included. Anyone can host their own; we charge for hosting it for people (owner, Dec 2026). So the server runs with plain Node and files on disk, not only on Vercel; both apps let you set the server address; self-hosters bring their own Google client. The licence stays MIT unless the owner changes it.

## Signing in
- **Web:** ordinary Google sign-in (authorisation code flow), handled by a few functions on the existing Vercel project.
- **Mac app:** Google blocks sign-in inside embedded web views, so the app opens the default browser. The web page signs in, then returns to the app with `dynadoro://auth?code=…`. The app makes a random secret before opening the browser and must present it to redeem the code, so another app that catches the link gets nothing. Codes are single use and short-lived. `application(_:open:)` in `mac/main.swift` needs to accept this second kind of link.
- **Apple, later:** needs the paid Apple developer account. An account is our own ID with one or more sign-ins attached, so Apple is added from a signed-in device. Don't match accounts by email: Apple can hide it.

## Encryption
Google says who you are but gives no secret to encrypt with. So:
- The first device makes the account key and shows a **recovery key** to save.
- Another device gets the key by entering the recovery key, which a signed-in device can show, or in the web app by scanning it as a QR code. (Approval from a signed-in device is not built.)
- Losing every signed-in device and the recovery key loses the synced copy. Say so plainly when showing it. Local files are unaffected.
- On the web the code that decrypts is served by us, so this protects stored data, not against a tampered site.

## What syncs
| Data | How two devices' changes combine |
|---|---|
| Page text and ticks | Three-way merge by line. Same words changed twice: keep both |
| New, renamed, deleted pages | Deletions are recorded, so an offline device doesn't bring a page back. An edit beats a deletion |
| Progress, folds, zoom | Per line; if both changed, the device that syncs last wins (counts: the higher) |
| Settings | Per setting; if both changed, the device that syncs last wins |
| Running timer | One timer across devices; the latest action (start, pause, done) wins |
| Wins, streak | Counted once, however many devices saw it |

Proposed, for the owner to confirm:
- Things tied to one machine stay on it: the pages folder, window and face positions, the hotkey, update checks.
- Every device shows the running timer; only the one you last used rings. A browser tab that is closed or asleep can't be relied on to ring.
- A device that was offline must not restart or end a timer with stale actions.

## Live links
A link holds a room ID and a key after the `#`. It shares one page (text and ticks), never settings or the timer. Needs: stop sharing, expiry, size and rate limits. Anyone with the link can edit. The current "copy" link stays.

## When an answer is lost
A write can land while its answer doesn't come back. The client notes each write before sending it (`sent` in its own state): the first 16 characters, which are random and so name that write. Its words go in `said`, apart from the names, so that 2.9.2 can still read `sent` if someone goes back to it. What's stored also carries `past`, the names (8 characters each) of the last 40 writes it was built on. So a device finds its own write even when others have written on top, and what it said then is what was last agreed. Without that, its own words would be merged as someone else's: a changed number would leave two lines, and a deleted line would come back.

While a send has had no answer, the client looks before it sends again, so failed sends can't push out the name of one that landed. At most the last 8 writes and 300,000 characters of their words are kept, until the next round that works, the link ends or the account is deleted. Versions up to 2.9.2 drop `past`, so an older device writing on top hides the write, as before. Tests: "answer lost" in `tests/sync.test.mjs`.

## When a link ends
The page goes back to merging through the account, whose words for it may be older or newer than what each device last had from the link. So the account notes which version of the link its words have (`rooms` in the vault: `{ r, v }`, plus the link's words once the page's own have moved on), and each device keeps the link's last version it had (`left` in its own state) until it's in the account. The older of the two is where both started from (`startedFrom` in `web/sync/client.js`). A device that hears of the ending through the account does the same. A send still on its way is waited for, up to 1.5 seconds, as it may have landed.

The notes alone never cause a write, because versions up to 2.9.2 drop them. If one of those is in use when a link ends, lines can still double or go missing, more often than when every device has 2.9.2: it writes the account again whenever it sees `past`. Also not fully covered: answers being lost just as a link ends (in simulations with 1 in 6 lost, 9 of 240 runs doubled, brought back or lost a line). Tests: "a link ended" in `tests/sync.test.mjs`.

## When a server hangs
The account and each live link go at their own pace (`go` in `web/sync/client.js`), so a request that gets no answer holds up only its own; it's given up on after 25 seconds. Links go first where they're quick: the account waits for them up to 1.5 seconds, because what it carries for a shared page is what the link last agreed on. After that it goes ahead with the link's last agreed words, and goes round once more when the link answers. `sync()` resolves when nothing is on its way; calling it meanwhile joins the round. Tests: "hangs" and "late" in `tests/sync.test.mjs`.

## What a check costs
A device asks "anything since version v?" far more often than it writes. On Redis, "no" takes 1 command: reading the end of the vault's or link's record. An account needs one more when its session hasn't been looked up in the last minute (`signedIn` in `server/server.mjs`), and each server instance remembers for itself. So a token can go on working for up to a minute after signing out; a deleted account ends at once, as its vault is gone. The limit on all requests is counted in each instance's memory too (`countHere`). Limits on new links, redeeming a sign-in and push are still counted in Redis, across instances. The version is read from the record itself (`peek` in `server/redis.mjs`): it comes after `data`, so keep it, `owner` and `used` last, in that order. If they move, checks still work but read the whole blob again. A send is 3 commands: `swap` compares the version and replaces the record in one script, without the lock. So nothing else may read a record and put it back (`touch` changes only `used`). Servers from 2.9 do, under the lock: while a deploy has both running, a write could be lost, so deploy at a quiet time. No second key holds the version, so an older server writing the same record can't make a change look like none. Upstash bills a script as one command plus one per call inside it (checked Dec 2026), so a script wouldn't make a check cheaper.

## How often it checks
`syncEvery` in `web/app.js`. Focus and coming back online sync at once. Otherwise, the first that fits:

| When | Every |
|---|---|
| Visible, and something arrived from elsewhere in the last 20s | 2s |
| Visible, and the open page has a live link, or something arrived in the last minute | 4s |
| Under 45s left in a running block, on the signed-in device that will ring | 4s |
| Visible and in use (a key, a click, focus or an arrival in the last 5 min), or something arrived in the last minute | 10s |
| Visible, or a block is running | 30s |
| Hidden, nothing running | 2 min |

Edits go out 0.9s after a pause in the typing, or every 4s without one. On a page with a live link, or if something arrived in the last minute, that's 0.3s and 1.5s. Typing is no reason to check: a send goes straight to the server, which refuses it if anyone else wrote, and only then does the device look. That saving pays for the quicker checks.

The 45s rule lets a pause made on another device arrive before this one rings. With the Mac window hidden and nothing running, the menu bar panel can be up to 2 minutes behind another device.

## When edits overlap
- Two changes to one line join if they're in different places (words, or the estimate). If one side is the other with more typed, the longer one stays. The same words changed two ways: both lines are kept.
- What arrived becomes "last agreed" the moment it's in the app, even if this device's own send is then refused. Otherwise the other person's words look like this device's edit on the next try, and come back as a second line.
- A page with a live link also syncs through the account. The link decides its words, also while it can't be reached (they wait on the device). The account carries a copy, put there only by the device that wrote them, and never over words the link hasn't had. If that server is down, a shared page's words don't move between your own devices either, until it's back.
- Versions up to 2.9 don't know these rules. One of them typing on the same page as a newer one still leaves doubled lines, as it always did.
- Page order: only a side that moved something puts its order first.
- The one thing this gives up: if two people each add a line in the same place at the same moment, and one line is exactly the start of the other ("Email", "Email Bob"), only the longer stays.

## Risks to settle first
- **Two sync systems.** Mac pages sync through iCloud Drive today. The owner will drop that once our sync works (Dec 2026). Until then, treat a change that arrives twice as one change. When dropping it: back up, move pages to a local folder, and note that `~/Documents` itself syncs through iCloud if "Desktop & Documents Folders" is on. People with no account lose the Mac-to-Mac sync they get now.
- **Losing writing.** Merge needs tests before it touches real pages, and a backup of `state.json` and the pages folder before first sync.
- **First sign-in** combines what's on the device with what's in the account. It never replaces either. Untouched sample pages aren't uploaded. A timer going on the joining device goes on, unless one is going in the account that was touched later; a sample page it runs on comes along (`firstJoin` in `web/sync/client.js`).
- **Signing out** keeps the pages on the device.
- Deleting an account deletes its server data.

## Build order
1. Merge and change tracking, with tests. No network.
2. Offline web app (service worker).
3. Live links.
4. Google sign-in, encryption, page sync.
5. Settings, timer, wins.
6. Apple sign-in.

## Needed from the owner before steps 3 and 4
- A Google Cloud OAuth client for `dynadoro.app`, with a privacy policy page.
- A database on the Vercel project for the hosted service (choose when deploying).
- Site copy that says "No account, no network" changes to say both are optional.

## State of the build (Dec 2026)
Built: merge (`web/sync/merge.js`), client and encryption (`web/sync/client.js`), server (`server/`), offline web app (`web/sw.js`), live links, Google sign-in, sync of pages, settings, timer and wins, quiet on devices you aren't using, a privacy page. Tests: `node --test tests/sync.test.mjs` (files), and with `STORE=redis` in front (the Vercel function on Redis).

Hosting is on Vercel (owner, Dec 2026): `api/index.mjs` with Upstash Redis (`server/redis.mjs`), at `https://www.dynadoro.app`.

Tried by the owner: live links on a preview deployment (real Upstash); real Google sign-in and sync against a local server, between two browser windows and the Mac app, including the return through `dynadoro://`.

Not built: Apple sign-in; approval from a signed-in device; a menu item for live links in the Mac app. Sync first ships in the Mac release 2.9.

Not tested: Google sign-in on the live site; two Macs; phones.

Known limits: moving a line on one device while another edits it can leave both copies. Two devices changing the same words of a line keep both versions. Deleting an account leaves its live links until they expire.
