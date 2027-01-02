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

## Paying for sync
Decided with the owner, 1 Jan 2027: charge from launch, not "free for now". $30 a year (two months free; $24 until 2 Jan) or $3 a month for sync between your own devices on our server, after a 14-day trial without a card. Tax is added on top everywhere (the owner, 1 Jan 2027). The app, files, live links and running your own server are free.

- **Off without the Polar keys** (`server/billing.mjs`, `server/README.md`), so a server someone runs themselves never charges.
- **Polar knows who has paid.** The server keeps a note of its answer. The webhook isn't believed, so it isn't checked for a signature either: it only makes the server ask Polar again, so a late, lost, repeated or made-up one can't change the answer. Without any webhook, a payment is still found when the app next looks, and the server asks about a paying account once a day, as Polar charges for a renewal 15 minutes after saying it has happened.
- **Only sending changes needs a plan** (`402` on `PUT /api/vault`). Reading never does, so a new device can always fetch what's there. Live and view-only links aren't touched, with one exception: a line edited together that the account already keeps waits until sync is back, as its words travel through the account ("Editing one line together"). Nothing is lost on either side. One shared after sync has stopped is kept by that device and works.
- **When it has stopped**, the app keeps the account and the pages, fetches what it hadn't seen once, and then leaves the server alone, asking about the plan every 10 minutes (15 seconds after a visit to the checkout). Each device rings for itself, as nothing tells it that another one will. What was written meanwhile goes out after paying.
- **Three days' grace** on a renewal, for a card being retried or Polar being down. Polar takes a subscription off the customer's state as soon as a renewal fails, and retries the card for three weeks, so the server looks for past-due ones too and counts from the failure. Until Polar gives up, the app points to Manage for a new card and doesn't sell a second subscription. None after cancelling: that ends on the day it was paid to.
- **The trial** starts at the first look at the plan, so accounts from before this get one too. Its end is kept for 400 days under the scrambled Google ID, so deleting an account and coming back doesn't start another.
- **Paying during the trial** starts the subscription that day; days left aren't added.
- **Deleting the account** cancels the subscription first. If Polar can't be reached, nothing is deleted.
- **Cost:** a write is checked against the plan at most every 10 minutes per server instance (2 Redis commands), and the app asks about its plan twice a day.
- Copies up to 2.11 don't know plans. Theirs says "sync has stopped" and goes on trying every 10 to 30 seconds; nothing is lost.

`node --test tests/billing.test.mjs` runs it all against a pretend Polar.

## Signing in
- **Web:** ordinary Google sign-in (authorisation code flow), handled by the sync server.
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
| Progress, folds | Per line; if both changed, the device that syncs last wins (counts: the higher). A fold made elsewhere never hides the line you're on |
| The line you have open (zoom) | Doesn't sync: it's where you are, so each device keeps its own (Jan 2027; it used to follow whoever opened a line last, which moved the caret mid-word). The stored page keeps the value it had, for copies up to 2.9.4 |
| Settings | Per setting; if both changed, the device that syncs last wins |
| Folders | In the settings as `folders: { list, at: { pageId: path } }`, not on the pages: an app from before folders passes settings on untouched, but takes fields it doesn't know off every page. Merged per page and per folder (`mergeFolders`). A deleted folder comes back if a page was put in it meanwhile. Joining an account adds both sides' folders together |
| Running timer | One timer across devices; the latest action (start, pause, done) wins |
| Wins, streak | Counted once, however many devices saw it |

Proposed, for the owner to confirm:
- Things tied to one machine stay on it: the pages folder, window and face positions, the hotkey, update checks.
- Every device shows the running timer; only the one you last used rings. A browser tab that is closed or asleep can't be relied on to ring.
- A device that was offline must not restart or end a timer with stale actions.

## Live links
A link holds a room ID and a key after the `#`. It shares one page (text and ticks), never settings or the timer. Needs: stop sharing, expiry, size and rate limits. Anyone with the link can edit. The current "copy" link stays.

## View-only links
Agreed as brief 27 (Dec 2026). A second kind of live link: whoever opens it sees a page, or one line and what's under it, and its changes as they happen, and can't change anything.

**A view-only link is a published copy, not a way into the page.** Each one is its own record on the server, with its own key. The sharer's devices write to it; nobody else can. It has nothing in common with the page's editable link: not the ID, not the key. So a line's link can't open the page, ending one leaves the other, and there's nothing in it to work backwards from. The cost: a change someone else makes through the editable link reaches viewers once one of the sharer's own devices has it. With all of them closed, viewers keep seeing the last version.

### Keys
| | Made by | In the link | On the sharer's devices | On the server |
|---|---|---|---|---|
| ID, 128 bits | server | yes | yes | yes |
| Reading key, AES-256 | sharer's device | yes, after the `#` | yes | never |
| Writing secret, 192 bits | server, told once in the answer that makes the record | **no** | yes | its SHA-256 only |

The secret is random, not derived from the ID or the reading key. The link is `#p=V` + `[server, id, reading key]`. Editable links start with `L` and copies with `0` or `1`; an app that doesn't know `V` says the link doesn't open.

### What the server checks
Additions only; `/api/rooms` is as it was.

| Request | Needs | |
|---|---|---|
| `POST /api/views` | rate limit shared with new live links | → `{ id, version, owner }`; `owner` is the writing secret |
| `GET /api/views/:id?v=` | the ID | as for a live link, with the same cheap "nothing new" |
| `PUT /api/views/:id` | the secret as `Authorization: Bearer` | 403 without it; then the usual compare-and-swap on `version` |
| `DELETE /api/views/:id` | the secret | 403 without it |

- Its own path and its own kind of record (`views`), so `/api/rooms/<a view's id>` finds nothing: there's no way to write to one by calling it an ordinary link. And a server from before this answers 404 to `POST /api/views`; a flag on `/api/rooms` would have been ignored there, and made a link anyone can edit.
- The record is the one live links have (`data`, `version`, `owner`, `used`, in that order), so the scripts in `server/redis.mjs` work unchanged. `peek` now also answers `owner`. A write is 5 Redis commands: a live link's 4, plus the look at the record's end. The secret of a record never changes, so checking it before the swap is safe.
- 30 days unread and unwritten and it's gone, like any live link. A sharer's device looks once a day, so it lives as long as one of them is in use.

### What someone can do
| Holding | Can | Can't |
|---|---|---|
| A view-only link (with their own client) | read what's shared, now and until it ends; pass it on; keep what they've read | write, end it, find the editable link, see the rest of the page or that there is one |
| An editable link | read and change the page, as today; make view-only links of their own | change or end the sharer's view-only links, or learn there are any |
| The server | see IDs, sizes, times and the secret's hash; withhold a version or serve an older one | read, or make up words: they wouldn't open with the key |
| A view-only link that has ended | nothing: the record is deleted | |

### Sharing one line
Zoomed into a line, Share is about that line and everything under it. What's sent is `{ kind, name, text }`, made from the branch alone: `text` is the line and the lines under it, moved to the left edge, and `name` is the line's own title. The page's name, the lines above it, progress, folds, front matter and backlinks aren't in it, because they're never handed to the code that encrypts. A copy (`Send a copy`) of a line is made from the same thing. `branchPage` in `web/app.js` and `packages/core` is the one place that cuts it out.

What the line itself says is shared, so a `[[Page › Line]]` written in it is too.

**Following the line.** A line has no ID, and two lines can have the same name, so its key isn't enough: delete the first "Email" and the key means the second. Instead the client keeps the page's text as it last saw it and where the line was, and works out where each edit took it (`track` in `web/sync/client.js`). Renamed, ticked, moved, indented: the link follows. When it can't tell, it takes the line for gone. Being wrong that way ends a link; being wrong the other way would publish someone's words.

- **Gone or emptied:** nothing more is sent. If it's back within a minute, with the same lines under it (undo, cut and paste), the link carries on; so does a line emptied and typed again. After that the link ends, as an editable link does when its page is deleted, and the app says so.
- **An edit that arrives from elsewhere** gets less benefit of the doubt than one made here: a line replaced by an unrelated one in the same place counts as gone, unless the device that did it says it's the same line. And it waits ten minutes before ending the link, as this device may only be behind.
- **The page deleted:** the link ends.

### The sharer's other devices
A link's entry (`{ d, s, r, k, w }`, plus `t` and `i`, the line's words and place) syncs with the account, so any of your devices can publish, and end it. It travels among the settings, as `link.<id>`. That's deliberate: versions up to 2.9.4 write back only the parts of the account they know, so a new part would be lost whenever one of them wrote, and put back by a newer one, for ever. Settings they don't know they carry faithfully. The client takes these entries out before the app sees its settings. An ended link leaves `0`, since those versions never delete a setting.

A device publishes after a round with the account, and only when its own words for the link have changed since it last published. So a device that wakes with old words doesn't put them over newer ones. If two write at once, the second looks, and leaves it if it already says the same.

Signing out takes the account's entries off that device: the links go on from the others.

### On the viewer's side
A view-only page isn't one of the viewer's pages. It's read into memory and shown on a screen of its own, which says "View only", and nothing is stored or synced, so there's no state to migrate and no older version that could try to edit it. The link stays in the address, so a reload shows it again. **Keep a copy** makes a page of their own from what's on the screen. When the link ends, what was there stays on screen until it's closed, and says it has ended. It checks every 4 seconds (2 while changes arrive), and not while hidden.

It shows only what's true for someone else. Pomodoros logged aren't shared, and start times would come from the viewer's clock, so neither is shown, and `?` questions that need them have no answer.

## Editing one line together
Agreed as brief 29 (Jan 2027). **Built, not released yet.** Older apps pause it: see "When an app that doesn't know the line changed it". Open a line, Share → Edit together: whoever has the link edits that line and what's under it. Nothing else on the page reaches them, and what they write lands only inside it.

### Which source decides
**A shared line's room hangs off one place only.** Its words enter the owner's side at one point and leave from the same point, so an edit has one way in and can't meet itself coming round another way. That point is the line's *keeper*:

| The page | Keeper | So |
|---|---|---|
| is in an account, with no link to the whole page | **the account** | any of the owner's devices may carry words between the two, one at a time |
| isn't in an account, or is shared as a whole too | **one device** (`by`) | only that device carries them |

Whole pages do it the other way: there the link decides and the account holds a copy. That doesn't carry over to part of a page. A Mac on 2.9.4 doesn't know about the line's link and writes what it changes into the account, so the account can't be only a copy.

To the other person it's an ordinary live link (`L`) to a page of their own. So the server and the link's format don't change, an app on 2.9.4 can open one, and their own account and devices work as for any live link.

### When the account is the keeper
The account says, in the same write as the page's text, which version of the room that text already has. So the two can't get out of step, and if two devices try at once the account takes one and the other looks again.

1. **In:** a device reads the room, merges what's new into the line *in the account's copy of the page*, and writes both back. The words show on its own screen only once the account has taken them.
2. **Out:** the page's words go to the account first, with the name of the write about to be made to the room and its words (`out`). Only then are they sent to the room. If the answer is lost, or that device goes away, any other finds the name in what the room has (`past`) and knows those words are the owner's own.

If the room doesn't name either (40 writes later, or someone on 2.9.2 or earlier wrote), the version nearest to what the room says now is taken as the starting point, and the older if that's a tie: a deleted line may come back, but none goes missing.

A device on 2.9.4 is one more writer to the account. It passes the entry on with the settings, as it does for view-only links.

### When one device is the keeper
It merges the room into its own page and sends from there, as for a whole page, noting each write before it's sent. The owner's other devices show the line as shared and can end it. If that device is off, words wait on both sides until it's back.

- **Signing in** hands a line to the account: page, room version and unanswered writes in one write. From just before that write until its outcome is known, the device leaves the room alone.
- **Sharing the whole page** as well takes the line back from the account first, and only then makes the page's link. If an older Mac makes the page's link, the first newer device to see it takes the line.
- **The page's link ending** hands it to the account again.
- **Signing out** leaves the account's lines to the other devices. A line this device keeps stays with it.

### What's stored
Entry: `{ d: page, s, r, k, o: secret that ends it, t, i: the line's words and place, h: hash of the page's text when placed, v: room version, b: the line's words at v, n: name of the write that made v, nt: the title last sent, out, by }`. In the account it's among the settings as `line.<id>`, for the same reason as `link.<id>`, and `0` once ended. A device also keeps, for itself, where each line is in its page and in the account's copy. Nothing in the app's own state changes, so there's no migration.

The room has `{ kind, name, text, past }`, as any live link has: made from the line and what's under it alone, by one function (`cutLine` in `web/sync/client.js`).

### What's inside the line
**Indentation alone decides**, also in code blocks: the line, and everything after it that's further in. An unclosed ``` can otherwise pair with one further down the page and take in what's between.

What comes from the room is put in order before it goes on the page (`inside`):
- The first line with words is the shared line. Its depth on the page is the owner's.
- Any other line at the left edge moves in one level, with what's under it. The other person sees it move in too.
- Blank lines at the edges stay in the room. They're someone about to type, and aren't put on the page or taken away.
- Everything deleted: what's under the line goes, the line itself stays. What they write next replaces its words.

Their page's name follows the line's title, with the next words sent. Renaming their page doesn't rename the line.

### Case by case
| | |
|---|---|
| Renamed, ticked | Ordinary edits, either side. Both at once: as in "When edits overlap" |
| Indented or moved within the page, by the owner | The link follows. Edits made inside it meanwhile go with it: the line is merged apart from the rest of the page, which has only a marker where it goes. A 2.9.4 device merges the page whole, so there "moving a line while another edits it can leave both copies" still holds |
| Indented by the other person | No change on the page; it moves back on theirs |
| Moved to another page, or deleted, by the owner | Nothing more goes either way. Back within a minute (ten, if it went on another device), by undo or paste, and it carries on, with what the other person wrote meanwhile. After that the link ends; they keep their copy |
| Deleted by the other person | The line stays, what's under it goes. If they delete only its title, the next line takes its place |
| Sublines, folds, code | Sublines and code are text and go along. Folds and logged pomodoros aren't sent |
| A shared line inside a shared line | Two rooms, one keeper. Each is merged in turn |
| A shared line on a shared page | One device keeps the line, as above |
| View-only and editable links to one line | Separate records and keys. Ending one leaves the other |
| The other person has an account | Their page is theirs, with a live link, as today |
| Ending it | The room is deleted and the entry becomes `0`. Both sides keep what they have. The page was already whole in the account, so there's nothing to put back |
| The page deleted | The link ends |

When it isn't certain which line is the shared one, nothing is sent or taken in (see "Following the line"). That includes a page both sides changed where the line can't be found on one of them: merging it whole could have put a line from the rest of the page in under it.

### When an app that doesn't know the line changed it
Versions before this feature (2.12 and earlier) merge a page whole and don't know where the shared line ends. So can someone with the link to the whole page. A private line can land under the shared one, or a line meant for it beside it, and afterwards that looks the same as the owner doing it on purpose. So it's noticed before anything is sent, and the line is **paused**: nothing goes to the other person or comes from them until its owner has looked and resumed.

- **The prints.** With each text a newer device writes, it leaves `g`, a hash of the page's text, and `c`, a hash of the line with what's under it. Older apps can't. In the account they're in the line's entry; in a whole page's room they're in `c`, by the line's `q` (8 characters that say nothing about it).
- **In an account, any change an older app makes to that page's text pauses the line**, also one beside it. Its timer, its settings and its other pages don't.
- **On a page that's shared whole**, someone editing elsewhere on it in a newer app pauses nothing: `c` still fits. A change in the line does, and so does any write by an older app, which drops the prints.
- **`mess`:** a device that merged the page whole while it had words of its own to add vouches for nothing until the others have all of it. It pauses the line again, because the owner can't have seen that merge.
- **While paused** the page is merged whole, like any other. Your own devices go on as usual.
- **Resuming** (Share, with the line open) is for the page as the owner sees it. If it changes before the account has heard, it stays paused. On a page that's shared whole, only the device that keeps the line can resume it.

With an older Mac in regular use on that page, this pauses often. Updating it is the way out, and the app says so.

### Known limits
- Versions up to 2.10 can double a line by themselves when they merge a page, shared or not (fixed in 2.11). The line is paused by then, so the owner sees it before the other person does.
- On a page that's shared whole too, a line of it you deleted while someone there changed it can come back beside the shared line, where the other person doesn't see it.
- On a page that's shared whole too, if someone there moves the shared line while one of your devices adds a line under it, the new one can stay where the shared line was. It's on your page, beside the shared line, and the other person doesn't see it. Nothing pauses, because what's under the shared line didn't change. The other way round, a private line landing under it, always changes `c`, so that does pause.
- On a page that's shared whole too, only one of the owner's devices keeps the line. If that device is gone for good, end the link and make a new one.

- A shared line too long for its room (400,000 characters once packed) says so and isn't sent until it's shorter. The page still syncs between your own devices.

### Three rules the random test taught
- What came from the account is noted as agreed before anything is waited for. Otherwise an app closed in between takes those words for its own, and they double.
- A line that crosses the shared one's edge is settled before the parts are merged (`across`). Otherwise it's new in one part and gone from another, and stays in both if the other side changed or moved it too.
- After a merge, nothing may be under the marker that stands for a shared line (`clear` in `mergeAround`). Otherwise a line from the rest of the page is shared by mistake.

Tests: "edited together" in `tests/sync.test.mjs` (random edits, and case by case; `RUNS`, `SEED` and `TRACE=1` help with a failure) and `apps/web/e2e/edit-together.spec.ts`.

### What it costs
An idle check asks once for the account and once per shared line, as for any live link. An edit is one write to the account and one to the room, and the account notes the room's new version at the next check, or with the next edit.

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
- A line moved on one side and changed on the other is one line, in its new place, with the change (`moves` in `web/sync/merge.js`; after 2.10). Only when its name is on the page once.
- Two changes to one line join if they're in different places (words, or the estimate). If one side is the other with more typed, the longer one stays. The same words changed two ways: both lines are kept.
- What arrived becomes "last agreed" the moment it's in the app, even if this device's own send is then refused. Otherwise the other person's words look like this device's edit on the next try, and come back as a second line.
- A page with a live link also syncs through the account. The link decides its words, also while it can't be reached (they wait on the device). The account carries a copy, put there only by the device that wrote them, and never over words the link hasn't had. If that server is down, a shared page's words don't move between your own devices either, until it's back.
- Versions up to 2.9 don't know these rules. One of them typing on the same page as a newer one still leaves doubled lines, as it always did.
- Page order: only a side that moved something puts its order first.
- The one thing this gives up: if two people each add a line in the same place at the same moment, and one line is exactly the start of the other ("Email", "Email Bob"), only the longer stays.

## Risks to settle first
- **Two sync systems.** iCloud Drive is no longer the default folder for new installs. The default is now local `~/Dynadoro`, which is not synced by macOS Desktop & Documents iCloud sync, and Dynadoro Sync keeps devices in step. Picking a cloud-synced folder shows a warning when syncing, and duplicate arrivals are still treated as one change.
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
- Site copy that says "No account, no network" changes to say both are optional.

## State of the build (Dec 2026)
Built: merge (`web/sync/merge.js`), client and encryption (`web/sync/client.js`), server (`server/`), offline web app (`web/sw.js`), live links, view-only links, Google sign-in, sync of pages, settings, timer and wins, quiet on devices you aren't using, a privacy page. Tests: `node --test tests/sync.test.mjs` (files), with `STORE=redis` in front (the Vercel function on Redis), and with `STORE=edge` (the Cloudflare Worker; about five minutes).

Hosting is on Cloudflare since 2 Jan 2027 (owner): `apps/edge`, a Worker with D1 and Durable Objects, at `https://www.dynadoro.app`, with the site and web app. To publish: `apps/edge/build-site.sh`, then `bunx wrangler deploy --env=""` in `apps/edge`. Pushing to `main` doesn't publish there. `dynadoro.app` is sent to `www` by a redirect rule in Cloudflare's dashboard. The accounts were copied with `scripts/copy-live.sh`. The Upstash database was deleted and the Vercel project disconnected from GitHub on 3 Jan 2027 (owner), so there's no way back to them. Keep the Vercel project, paused: deleting it would let someone else claim `tempo-xi-livid.vercel.app`, where 2.5 and 2.6 look for updates (they only install what our key signed). `vercel.json` stays: `build-site.sh` takes its headers from it. `api/` and `server/redis.mjs` stay for people who host on Vercel themselves. A change to the server's rules goes in both `server/` (self-hosting) and `apps/edge`. Errors show in Cloudflare under Issues and Logs (`observability` in `wrangler.jsonc`). Request logs stay off: they'd keep the sync socket's session token.

### Turning PushDO on and off (Cloudflare)
Ringing a closed web app uses `PushDO` Alarms (`apps/edge/src/do/push.ts`) and stays off while `PUSH_KEY` is unset. On live since 2 Jan 2027; the owner's phone rang with the app closed.

**To turn it on:**
1. “Ringing when the app is closed” has to be in `site/privacy.html` first (it is, since 2.17). Then build the site and web app from the repo root:
   ```sh
   apps/edge/build-site.sh
   ```
2. Deploy the live Worker (in `apps/edge`) so the privacy page is live before push can send anything:
   ```sh
   bunx wrangler deploy --env=""
   ```
3. Check `https://www.dynadoro.app/privacy` in a browser and confirm the **Ringing when the app is closed** section is live.
4. Generate a VAPID private key once from the repo root (**run this and the next command in your own terminal, never in a chat**):
   ```sh
   node server/push.mjs
   ```
   Copy only the base64url value after `PUSH_KEY=` and keep a backup — replacing the key later stops ringing phones until each phone opens the app again.
5. Set the secret on the live Worker (in `apps/edge`, in your own terminal — this takes effect immediately):
   ```sh
   bunx wrangler secret put PUSH_KEY --env=""
   ```
   Paste the key value. (`PUSH_CONTACT` is optional; if unset, `PushDO` defaults to `PUBLIC_URL`, `https://www.dynadoro.app`.)
6. Verify on a real phone with the app closed:
   - Confirm `GET https://www.dynadoro.app/api/push` returns `{"key":"..."}` (non-null).
   - Open `https://www.dynadoro.app/app/` on a real phone (installed on the Home Screen on iPhone), allow notifications under `Settings → This device`, confirm **Ring when it’s closed** is on, start a short block, close the app completely, and confirm the phone rings when the block ends.

**To turn it off again:**
1. Delete the secret on the live Worker (in `apps/edge`, in your own terminal):
   ```sh
   bunx wrangler secret delete PUSH_KEY --env=""
   ```
   `GET /api/push` immediately returns `{"key": null}` and `POST /api/push` returns `501`, so apps stop scheduling new rings. Any `PushDO` alarm already waiting gets `"refused"` without sending and drops its stored plan once the last scheduled block end passes (within 20 hours).
2. If turning it off permanently, remove the "Ringing when the app is closed" section from `site/privacy.html`, rebuild with `apps/edge/build-site.sh`, and redeploy with `bunx wrangler deploy --env=""`.

Tried by the owner: live links on a preview deployment (real Upstash); real Google sign-in and sync against a local server, between two browser windows and the Mac app, including the return through `dynadoro://`.

Not built: Apple sign-in; approval from a signed-in device; a menu item for live links in the Mac app. Sync first ships in the Mac release 2.9.

Not tested: Google sign-in on the live site; two Macs; phones.

Known limits: moving a line on one device while another edits it can leave both copies. Two devices changing the same words of a line keep both versions. Deleting an account leaves its live links until they expire.
