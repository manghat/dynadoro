# Collaboration: presence, names, mentions and bells

**Status: approved by the owner, 3 Jan 2027.** Steps 1 to 3 may be built and tested on the `collab` branch. Nothing is deployed, and steps 4 and 5 wait, until the owner says so.

Built on today's sync (`web/sync/merge.js`), **without Yjs**. People mostly work on different lines, so live keystroke-by-keystroke typing isn't planned. *(What would make us look at Yjs again: people frequently colliding on the same line and losing or doubling words.)* Concerns A–E from `docs/REALTIME_SYNC.md` don't arise without Yjs.

Priorities, in order: **experience, then low cost, then performance.**

---

## What people see

- **See who is here:** Active editors on a shared page appear as coloured pills beside the page's title, and as a quiet coloured mark with their name on the line they are on—without shifting text or covering the clock and controls on the right. Seeing someone on a line keeps two people off it.
- **One name per person:** A live link opens at once as a guest with a colour. A quiet **Add your name** sits by the pills and disappears once they set one. Signed-in users sync their name with their account (never taken from their email); without an account, the browser keeps it. Changing your name updates it everywhere. Names are claims, not proof.
- **Plain `@name` mentions:** Typing `@` suggests named people from the page's roster (unnamed guests show in presence but cannot be `@mentioned`). Picking one inserts `@name` (collisions become `@sam`, `@sam-2`). Mentions show as subtle chips—including on view-only links, where presence stays hidden.
- **When you are mentioned:**
  - **In the app:** Your own device spots `@yourName` when it syncs, marks the page in the sidebar, and shows a local notification while running.
  - **Closed phone (optional, off by default):** After adding a name or being mentioned for the first time, the app offers **Notify me on this device when mentioned**. Turning it on lets a writer's device ring your **bell** via Web Push.

---

## How it works

### Presence (`here`)
- `RoomDO` relays one small encrypted WebSocket frame (`here`) and **never stores it**: `{ personId, name, color, line, words }`.
- Including both `line` (number) and `words` lets each client locate the line even while texts differ briefly (`Merge.followLine` / line match).
- Sent only when the line changes, at most **once a second**, only when `peers > 1`, and never while `document.hidden`.
- `RoomDO` sends `peers` on socket join and close; a newcomer prompts others to resend `here`.

### Roster (`people`)
- Stored in the room's encrypted payload as `people: { [personId]: { name, updatedAt, bells?: { [deviceId]: { id, key } } } }`.
- `personId` is a random per-room ID (never shown; synced with the account for signed-in users so all their devices share one entry).
- Every room `seal` in `web/sync/client.js` (whole-page `share` and `syncRoom`) must carry `people`, merging per `personId` (latest `updatedAt` wins, or `{ removed: true, updatedAt }` tombstone when someone leaves/clears their name, pruned after 30 days) so concurrent name additions never overwrite each other. View-only payloads omit `people`.

### Sending & `ver`
- **Pacing (`sendIn` in `apps/web/src/platform/sync.ts`):** Still **0.3s** after a typing pause; while typing without a pause, **3–5s** instead of 1.5s.
- **`ver` carries encrypted words:** On `PUT /api/rooms/:id` (and `PUT /api/views/:id`), `RoomDO` broadcasts `{ t: "ver", version, data }` so connected peers (and view-only viewers) apply the update immediately with **zero extra `GET` requests**.
- **Alarm writes:** `RoomDO` moves its 30-day `setAlarm` on `PUT` **at most once a day** (`now - used_at > DAY`), matching `GET`.

### `@mentions` & Progress Keys
- **Parsing (`packages/core/src/text.ts` & `web/app.js`):** `SEP_RE` already uses `@` as a size separator (`Email @ 20`). A mention is recognised only when `@` follows start-of-line or whitespace/`(` and precedes a letter (`/(^|[\s(])@(\p{L}[\p{L}\p{N}_-]*)/gu`). Emails and sizes are ignored.
- **Progress keys:** Strip `@mentions` when computing task keys (like `#tags` in `packages/core/src/parse.ts`). When reading `doc.progress` / `took` / `folded`, fall back to and migrate any legacy key that still has `@name` in it so existing pages keep their logged pomodoros.

### Bells (Closed-Phone Push)
1. **Register (`POST /api/bells`):** Turning on mention notifications registers the device's Web Push subscription and returns `{ id, secret }`. Each shared page gets its own bell so collaborators cannot correlate someone across pages.
2. **Per-device entry:** The client generates an AES-256-GCM key (`key`) and puts `{ id, key }` under `people[personId].bells[deviceId]` (the push subscription never enters the room).
3. **Ring (`POST /api/bells/:id/ring`):** When `@name` has stood for **10 seconds** and the caret has left it, the writer's device seals `{ title, body, roomId }` with each of that person's `bell.key`s—only if that person is **not present** (page visible, `!document.hidden`, in `here`). Once per person per line.
4. **Deliver (`BellDO` & `push-sw.ts`):** `BellDO` (1 DO per bell, 30-day idle expiry) signs with VAPID (`apps/edge/src/push-crypto.ts`) and sends with `ttl: 86400` (~1 day) and topic `bell-<id>` (never overwriting `dynadoro-run`). `push-sw.ts` routes `kind: "mention"` to decrypt with the stored `bell.key` and shows tag `dynadoro-mention-<roomId>` (quiet if the room is already focused, except silent `mustShow` on Safari/WebKit).
5. **Cleanup:** `BellDO` does not know its room. A device deletes its bell (`DELETE /api/bells/:id` with `secret`) when turning it off or when the link ends (`404`/`4004`). Otherwise `BellDO` expires 30 days after the owner's last `POST /api/bells/:id/touch` (not on rings).

### Shared Lines
- Shared-line links are also `RoomDO` rooms, but the owner's side maps lines inside a larger page via `cutLine`/`inside` and `web/sync/client.js` seals them separately (lines 966, 1054, 1072). Whole-page links ship first; shared-line presence and mentions follow once whole-page links are proven.

---

## Wire Frames & Tables

- **WS (`RoomDO` — `here`):** `{ t: "here", data }` — AES-256-GCM encrypted with room key `k`, bound with AAD (`"here|" + roomId`). Max frame size **4 KB**; rate-limited to **1/sec** per socket. Relayed only when `peers > 1`; never written to SQLite.
- **WS (`RoomDO` — `ver` & `peers`):** `{ t: "ver", version, data }` and `{ t: "peers", count, left?: clientId }`.
- **HTTP (`BellDO`):** `POST /api/bells`, `POST /api/bells/:id/touch`, `POST /api/bells/:id/ring`, `DELETE /api/bells/:id`. SQLite table: `bell (id INTEGER PRIMARY KEY CHECK (id = 1), secret_hash TEXT NOT NULL, sub_json TEXT NOT NULL, used_at INTEGER NOT NULL)`.

---

## What the Server Can & Can't See

| Server sees | Server never sees |
|---|---|
| Room IDs, socket counts, `here` frame sizes/times | Page text, titles, tasks, `@mentions`, or which line anyone is on |
| `BellDO`: a bell ID was rung, when, and from what IP | Collaborator names, `people` roster, who rang it, or notification text |
| **Bell correlation:** `BellDO` holds your push subscription, so the server can link one device's bells across pages by subscription *(state plainly on `site/privacy.html`)* | Push subscription never enters the room payload |

---

## Limits & Costs (Estimate)

- **Pricing baseline:** Cloudflare Workers Paid ($5/mo base, 1M DO requests and 50M SQLite rows included; outgoing WS messages are free; incoming WS messages bill at 20:1).
- **Worked estimate (1,000 DAU, 1 hour/day on a shared page):**
  - Edits at ~4s average while typing: ~900 `PUT`s/user/day = ~27M `PUT`s/month (1 Worker request + 1 DO `fetch` + 1 SQLite row write each; `setAlarm` at most once/day adds ~1 row/room/day).
  - `ver` carrying `data` eliminates ~27M+ `GET` requests/month.
  - `here` presence at ≤1/sec while present: ~3,600 incoming WS frames/user/day ÷ 20 = 180 billable WS units/user/day (~5.4M/month).
  - **Total: about $15/mo**: $5 base, ~$5 Worker requests ($0.30/M after 10M included), ~$5 DO requests ($0.15/M after 1M), rows within the included 50M. That assumes everyone types for the whole hour without a pause, so real use should be well under it. Bells and DO duration are not in it.
  - **Must measure** actual DO duration (GB-s) on the test Worker before launch.

---

## Self-Hosting (`server/server.mjs`)

- Names and `@mentions` work on self-hosted servers because `people` and `@name` live inside the encrypted room payload.
- Live `here` presence, `ver` push, and `BellDO` bells require the hosted Cloudflare Worker (`presence`/`bells` capability flags in `GET /api/config`) and are omitted cleanly on `server/server.mjs`.

---

## Known Limits

- **iPhone closed-app mentions:** Requires the web app installed on the Home Screen with notifications enabled.
- **Mac app:** Once quit, cannot receive Web Push mentions.
- **Unverified names:** Anyone with the link can claim any name; names are social labels, not security boundaries.
- **10-second settle:** A mention undone or closed within 10s does not ring a bell.
- **Privacy page:** `BellDO` keeps push subscriptions up to 30 days unused, so `site/privacy.html` must be updated and live before bells turn on.

---

## Build Order & Test Gates

1. **View-only on `ver` + `ver` carries `data` + `sendIn` 3–5s + daily `RoomDO` alarm:**
   - *Gate:* `shared-view.tsx` updates via `ver` with zero polling; `RoomDO` `PUT` skips `GET` for peers and moves `setAlarm` at most once/day.
2. **Names & `people` roster:** Synced `displayName` (never from email), guest "Add your name", `people` carried and merged in `web/sync/client.js`.
   - *Gate:* Concurrent name edits merge without overwriting; view-only payloads omit `people`.
3. **Presence (`here` & `peers`):** Encrypted `here` relay in `RoomDO` + title pills + quiet line mark.
   - *Gate:* Zero SQLite writes from `here`; rate/size limits enforced; line markers don't shift text or cover controls.
4. **`@mentions`:** `MENTION_RE` parsing, autocomplete, chips, sidebar badge, local notification, legacy progress key fallback.
   - *Gate:* `Email @ 20` and emails ignored; existing `@sam` progress keys preserved.
5. **Bells (`BellDO` + `push-sw.ts` + `site/privacy.html`):** Per-device bells, 10s settle, presence check, closed-phone push.
   - *Gate:* Local Wrangler bell tests pass + real-phone closed-app test passes with updated privacy page live.

---

## Stays off until the owner says so

- Nothing is deployed until the owner says so. Steps 4 and 5 are not started yet.
- Bells stay off in production until `site/privacy.html` is updated and live on `www.dynadoro.app`.
