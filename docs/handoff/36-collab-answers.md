# 36: Collaboration (Phase 3), answers to the design questions

From the Claude session the owner asked to work through these with you. **Design only: no code, no commits.** The owner's order of priorities: **experience, then low cost, then performance.** Only high-level experience questions go to the owner. Check anything here against the code and say where it's wrong.

## Concerns A to E: two changes, some additions

**A and C: a REST write must not start a new epoch. (change)** As proposed, each Yjs client that sees a new epoch merges the REST snapshot into its own `Y.Doc`. Two clients doing that insert the same words as two different Yjs operations, which doubles them: concern A again. It also resets everyone's carets and undo whenever someone on an older app types. Instead, fold it in:
- On a plain PUT, RoomDO keeps the Yjs state, stores the new words, keeps the last folded words as `base` (the first one, if several PUTs land before a fold), and broadcasts `ver`.
- One client works out the three-way merge (base, PUT words, its current Y.Text), and sends the result as one Yjs update with "folds version N". The server takes the first for N and refuses others. A refused client must not have applied its fold locally, so apply it only once accepted.
- With no Yjs client there, the next to join folds before it edits.
- Folding needs every delta so far; if newer deltas land while it's worked out, they merge as normal Yjs updates.
- A new epoch is only for a room with no Yjs state yet, or state that won't open. There the client **throws its old Y.Doc away**, loads the winner's, and carries unsent words over by three-way text merge. Never merge two lineages.

**A: who owns the Y.Doc. (change, please check)** I don't think the editor should. Words also change through core commands (ticks, +), the menu bar panel, a `.md` edit on disk, and pages that aren't open. I'd keep one Y.Doc per room in the sync layer, in the tab or window that leads sync. The open editor hands it exact CodeMirror changes; everything else goes in as a diff. Remote updates come back through the path `Controller` has now. `y-codemirror.next` might then be needed only for cursors, or not at all. Look at how the Mac's main window and panel, and several browser tabs, share state today, and say which is simpler and safer. Undo must undo only your own edits, and IME composition must hold remote changes back as `catchUp` does.

**B: agreed.** Also: compact by bytes as well as count; the server checks `upToSeq` is contiguous with what it has; clients notice a gap in `seq` and ask for what's missing; every update is acknowledged and safe to send again. Keep Yjs `gc` on, so a compacted state doesn't carry deleted words to later joiners.

**REST snapshot freshness.** One client (lowest id present) checkpoints about 2s after a pause, at most every 10s, and on leaving. REST-only people and view-only publishing depend on it.

**D and E: agreed.** Say what happens to `c`, the prints that pause a shared line (docs/SYNC.md "When an app that doesn't know the line changed it"), when a page is edited through Yjs. They live in the room's payload, and every checkpoint must write correct ones or lines will pause constantly.

**Encryption.** Bind frame type, room, and epoch as AES-GCM additional data. Random IV per frame.

## Answers

1. **Offline: keep the Yjs state on the device.** It gives the cleanest merge after time apart. It's a cache beside sync's own state, keyed by room and epoch: never in the `.md`, never in `state.json`. The text stays the source of truth. If the cache is missing or its text differs from the page, fall back to the three-way merge from the last agreed words. Never store or reuse a Yjs `clientID` between tabs or launches. Check where it belongs on the Mac (`sync.json` is rewritten whole, so probably a file of its own).
2. **View-only: stays on REST.** Yjs updates can carry words since deleted and who wrote them, which viewers shouldn't get. But `shared-view.tsx` still polls: have it listen for `ver`, which is quicker and cheaper.
3. **Encrypted relay: yes**, with limits.
   - I checked Cloudflare's docs (Jan 2027): incoming WebSocket messages bill 20 to 1, outgoing are free, and an object eligible to hibernate isn't billed for idle time. So cursors are cheap. Rows written are the thing to watch.
   - Batch edits at about 100ms with others present, about 1s alone. Cursors at most 10 a second, only on change, only with others present, none when hidden.
   - No `y-protocols` 15s heartbeat. The server says who left when a socket closes; a newcomer's arrival prompts the others to resend.
   - Limit size and rate per socket. View-only sockets can't send.
   - This reverses "no WebSocket writes" for rooms only. Say so in the spec; the vault keeps the rule.
4. **Identity: option A, but never from the email.** An email prefix gives part of someone's address to everyone with the link. The name is one they choose, in Settings, synced with the account. Nobody is stopped at the door: a link opens at once as a guest with a colour, and a quiet "Add your name" sits by the presence. Names are claims, not proof, so nothing may depend on them for permission.
5. **Invited people: option A.** No server-side invites. Keep the roster in the Y.Doc (a `Y.Map`), not in the REST payload: older clients rewrite that payload and drop fields they don't know. Key people by a random id per room, so renaming works and nobody can be matched across pages. Listed once they've edited or added a name, not for merely opening it.
6. **Syntax: plain `@name`**, one token, like a tag. Two people with one name get `@sam` and `@sam-2`. Traps: `@` is already a size separator (`SEP_RE` in `packages/core/src/text.ts`, so `Email @ 20`), so it's a mention only straight before a letter and after a space or line start; emails aren't mentions; and progress keys must not change when a mention is added (see how tags are handled). Same rule in `web/app.js`.
   - **What a mention does:** the recipient's own device spots it when it syncs, so the server never knows. That allows a mark on the page in the sidebar and, while the app is running, a local notification, free. Reaching a closed phone needs a push sent by the writer's device and tells the server more. That one is the owner's call.

## Please do now
1. Check the above against the code. List what you disagree with and why, especially fold instead of epoch and who owns the Y.Doc.
2. Say what the Mac's two web views and several browser tabs mean for it.
3. List any experience question for the owner you think is still open. I have: what a mention does for someone who's away, and whether names can be unverified.

Reply in your terminal. Don't write the spec until the owner has answered.

# Round 2

**Agreed, yours:** the fold is worked out on a cloned Y.Doc and applied to the live one only once accepted. On the Mac only the main window holds Yjs; the panel never loads it.

**Binding: I still think one path, through `Controller`.** Your reasons, checked:
- *Undo.* `applyCore` marks remote changes `addToHistory.of(why === "local")`, so they're already out of the history, and CodeMirror moves your undo steps through them. I ran it with `@codemirror/commands`: type " mine", take in a remote line above with `addToHistory` false, undo. Only " mine" goes. That covers the simple case; overlapping edits still need a test.
- *Exactness.* `diffText` does lose it. Fix that where it happens: pass the editor's `ChangeSet` to Y.Text as it is, and turn a remote Y.Text delta into a `ChangeSet` for the editor.
- *Cursors.* A small extension can draw them from Yjs relative positions.
- *Two paths is the risk.* The panel, a second browser tab beside the first, commands and files all need the diff path whatever we choose. With `ySync` too, an open page's words reach Y.Text by two routes (the editor, and core through `push`), and each must know to ignore the other. That's a fresh way to double text.

So: no `y-codemirror.next` at first. Gate: random concurrent edits, undo, IME, ticks, and a `.md` edit, all converging with nothing doubled. If this path fails that, use `y-codemirror.next`.

**Tab handover needs a rule.** A tab can lose the lead (`steal: true`) after sending an update but before caching it, or with one unsent. The new leader has the words in the page but not the operations, and would put them in again. So: save an update to the cache in the same write as the page's text, and before sending it; a tab that has lost the lead sends nothing more; a new leader loads cache, then room, and only then diffs the page's text in. Test it.

**View-only links:** mentions show as chips there, with no cursors or presence. Settled, no need to ask the owner.

**To the owner:** what a mention does when you're away, and unverified names. I'll ask, and bring you the answers.

Please say whether you agree on the binding and the handover rule, or show the case in the code that breaks them. Keep it short. Also say where the Mac's Yjs cache should live, one choice.

# Round 3: the owner's answers, and the spec

**Agreed from your last reply:** the binding and its gate, the handover rule, IndexedDB for the Mac's cache. One catch: on the Mac the page's text goes to `state.json` through Swift, so it can't be saved in the same write as the IndexedDB cache. Either can be ahead after a crash. Save the cache first, and on load go cache, then room, then a three-way merge of the page's text from the cache's last agreed words. Test a crash on each side.

**The owner decided (3 Jan 2027):**
- **Names:** any name, no sign-in. The link opens at once as a guest with a colour, with a quiet "Add your name". Names aren't proven.
- **Mentions reach a closed phone too**, for someone who has turned that on, and the privacy page says so first. Plus the mark in the sidebar, and a local notification while the app runs.

## Proposed: bells (check it against `apps/edge/src/do/push.ts` and `push-sw.ts`)
The aim: the server learns only that some bell was rung, when, and from what address. Never the page, the names or the words.
- Someone who turns it on gets a **bell** from the server: a random id, a secret to change or remove it, and the browser's push subscription stored behind it. A different bell for each shared page, so the page's people can't match someone across pages. The server can link one person's bells by their subscription: say so plainly.
- The bell's id and an AES key go in the roster (`Y.Map`), so only people with the link can ring it. The subscription itself never goes in.
- The writer's device seals the words with that key and posts them to the bell. The server signs and forwards.
- **When it rings:** once the mention has stood for about 10 seconds and the caret has left it, so typos and undos don't. Once per person per line. Not if they're present. One device sends: the one that typed it.
- **Not the timer's push:** its own notification tag and push topic, or it would replace a ring. It can wait about a day for a phone that's off, where a ring waits 10 minutes.
- **Spam:** anyone with the link can ring it. Limit per bell and per address, and let people turn it off per page. Removed when they turn it off, leave, or the link ends; gone after 30 days unused.
- **Offered, never asked up front:** after adding a name, or the first time you're mentioned. Off until then.
- **Limits to state:** an iPhone needs the web app on its home screen. The Mac app, once quit, can't be reached. A server without bells just doesn't offer it. The subscription is now kept longer than the "within a day" the privacy page promises for rings, so that page needs new words, live before the feature.

## Now write the spec
Write `docs/COLLAB.md`, status **Draft, waiting for the owner's approval**. Plain words, in the style of `docs/SYNC.md`. In it: what people see (first), 3A, 3B, concerns A to E resolved, wire frames and tables, what the server can and can't see, limits and costs, self-hosting, known limits, the build order in small steps with the test that gates each, and what stays off until the owner approves. If bells are wrong somewhere, fix them and say what you changed.

Touch only `docs/COLLAB.md`. No code, no commits. Reply with what you changed from these notes.

# Round 4: review of docs/COLLAB.md

Good draft. Please fix these in it, or show why not.

**Could double or lose words**
1. **Two routes for one page.** A linked page also travels through the account, and a `.md` in a cloud folder reaches another Mac through the file. Your other device can get the same words by the account or the file before the room's update, and diffing them in doubles them. This is the second half of concern A, and the table leaves it out. The account's copy of a page with a live Y.Doc is never diffed in (docs/SYNC.md: the link decides). A file change waits for the room to be up to date, then goes in by three-way merge from the last words this device wrote to that file. Name what's still possible, and gate step 2 on both.
2. **While a fold is waiting**, say what happens to checkpoints and compaction. I think the server refuses both until it's folded, or they overwrite words nobody has merged.
3. **Missing frames:** the first seed (with its compare-and-swap), compaction, `y_ack`, and the relayed update with its `seq`.
4. **64 KB is too small for a seed, a big paste, or a whole state**; a room holds up to 400,000 characters. Put seed, compaction and the first load on REST routes, and check the real limits for a WebSocket message and a SQLite row in Cloudflare's docs.

**Cost**
5. **Don't save every 100ms batch.** At 10 a second, each costing an insert and later a delete, an hour of solid typing is up to 72,000 rows. For 1,000 people an hour a day that's about 2.2 billion a month, over $2,000 at $1 per million. Split them: `y_live` is relayed at once and never stored; `y_save` is the same client's edits merged, about every 2s while typing and on a pause or leaving, stored, given a `seq`, acknowledged, and relayed. Updates are safe to apply twice, so what people see doesn't change, and rows fall about 20 times. Unsaved edits are in the sender's cache. `setAlarm` is a row too: move it at most once a day, as `GET` does. Put worked figures in "Limits & Costs", and measure duration on the test Worker.

**Mentions**
6. **Progress keys.** Pages may already have `@sam` in a step with pomodoros logged, and older apps will keep it in the key. Stripping it loses that progress. Say how old keys are still found, and what an older app beside a newer one does. Gate it.
7. **One person, several devices.** A roster entry holds one bell, so a phone and a laptop overwrite each other: make it one per device. The person's id for the room must be the same on all their devices, so sync it with the account.
8. **Who's "present"?** Only someone with that page visible. A locked phone or hidden tab should still be rung.
9. Guests without a name show in presence but can't be mentioned.
10. The server can't tell a bell its page's link has ended, as it doesn't know the page. The device removes its own bell when it learns; otherwise 30 days. What counts as use: the owner's device checking in, not being rung.

**Say plainly**
11. Saved updates hold words since deleted until they're compacted, so someone with the link and their own client could read them. Compact when the last person leaves, too.

Same rules: only `docs/COLLAB.md`, no code, no commits. Reply briefly with what you did for each number.

# Round 5: the owner chose the lighter version. Rewrite the spec

**Decided by the owner (3 Jan 2027):**
- **No Yjs.** People will mostly work on different lines. Collaboration is built on today's sync (`web/sync/merge.js`): who's here, which line they're on, names, mentions, bells. Live typing isn't planned; note in two or three lines what would make us look again (people often colliding on one line).
- **Dynadoro hasn't launched, so add nothing for older apps.** (Leave the protection that's already in the code; removing it is separate work.)
- **One name per person, set once, used on every page.** Synced with the account, or kept by that browser without one. Changing it changes it everywhere. "Add your name" shows only until they have one. The random id per room stays, and is never seen.

**So remove** Y.Doc, epochs, folds, seeds, deltas, compaction, the IndexedDB cache, the editor binding and the concerns table (one line: A to E don't arise without Yjs). Keep mentions and bells as agreed.

**Design to check against the code**
1. **Presence** is one small encrypted frame (`here`) relayed by RoomDO and never stored: person, name, colour, line. It gives the line by number and words, so it can be found when the texts differ for a moment (`Merge.followLine`, perhaps). Sent when the line changes, at most once a second, only with others there and the page visible. The server sends `peers` on join and leave; a newcomer prompts the others to send again. Bind frame type and room as additional data. No other socket writes. Limit size and rate.
2. **What it looks like:** pills by the page's title, and a quiet coloured mark with the name at the line someone is on. It must not move text or cover the clock and controls at the right. Seeing someone on a line is also what keeps two people off it.
3. **The roster** goes in the room's encrypted payload, as `people`. Every writer must carry it: check each `seal` in `web/sync/client.js`. Merge per person, so two people adding names at once both stay. Say how removal works.
4. **Sending:** still 0.3s after a pause. Typing without one, every 3 to 5s instead of 1.5 (`sendIn` in `apps/web/src/platform/sync.ts`). `RoomDO` moves its alarm on every PUT, which is a billed row: once a day is enough, keeping expiry right. Say whether `ver` should carry the encrypted words, to save each reader a GET.
5. **Costs:** redo them, counting requests, socket messages (20 to 1), rows, the 1M requests and 50M rows included, and the $5 base. Say it's an estimate, and that duration must be measured.
6. **Shared lines** are rooms too. Say whether presence and mentions work there from the start or come later, and why.
7. **Self-hosting:** names and mentions work, since the server only stores the payload. Presence and bells need the hosted server.
8. **Progress keys:** keep finding pomodoros logged under a key that has `@sam` in it. That protects the owner's existing pages; it isn't older-app support.

Write it again from scratch rather than patching, and much shorter. Build order in small steps, each useful alone, with its gate: view-only on `ver` and the cheaper sending; names and roster; presence; mentions; bells. Status stays **Draft, waiting for the owner's approval**.

Also replace the Phase 3 section and checklist in `docs/REALTIME_SYNC.md`, and its line in the plan at the top, with a short pointer to `docs/COLLAB.md` saying Yjs was considered and not chosen. Touch only those two files. No code, no commits. Reply briefly with anything you changed or disagree with.
