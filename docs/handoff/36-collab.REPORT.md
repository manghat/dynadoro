# 36: Collaboration (Steps 1 to 4) — Report

Branch: `collab` (in `/Users/ashwinmanghat/Documents/Code/products/dynadoro-wt/collab`). Nothing deployed, pushed, merged, or installed.

## What was built

### Step 1: Cheaper and quicker updates (`fa0f8d5`, review fixes `5f033b8`)
- **`RoomDO` (`apps/edge/src/do/room.ts`, `apps/edge/src/do/sync-base.ts`):**
  - `PUT /api/rooms/:id` and `PUT /api/views/:id` broadcast `{ t: "ver", version, data }` so connected peers and viewers apply updates immediately without extra `GET` requests.
  - `RoomDO` moves its 30-day idle `setAlarm` on `PUT` at most once a day (`now - snap.used_at > DAY`), matching `GET`; `alarm()` still checks `used_at` before expiring.
- **Client merge path (`web/sync/client.js`, `packages/sync/src/ws.ts`, `apps/web/src/platform/sync.ts`):**
  - `ver` frames carrying `data` are buffered via `client.pushRoom(r, version, data)` and consumed inside `syncRoom` and `readRoom` through the exact same decrypt, `cleanPage`, `agreed`, and `Merge.mergePage` path as `GET`—never straight onto the page.
  - Out-of-order versions are ignored; bad/unopenable pushed frames are dropped and fall back to `GET`; `pushed` is cleared when a link ends or the user signs out; `syncRoom` only skips `GET` on a stale push when the page has no unsent words or roster changes.
  - `sendIn` pacing in `apps/web/src/platform/sync.ts` stays `300ms` after a pause when working together and changes continuous typing without a pause from `1500ms` to `4000ms` (`state.test.ts` updated in `fb71491`).
- **View-only on `ver` (`apps/web/src/platform/view-watch.ts`, `apps/web/src/shell/shared-view.tsx`):**
  - `SharedView` connects a `views` WebSocket when the server reports `ws: true`, decrypts `ver.data` via `Sync.openView`, and drops aggressive 2s/4s polling in favor of a slow 2-minute fallback while connected.
  - Remembers the newest `wantVersion` heard during an in-flight `look`, always checks once on returning to the tab (`visibilitychange`) or coming `online`, and retries promptly if `look` fails while the socket is up.

### Step 2: Names & `people` roster (`033ae94`, review fixes `91cef0d`, `530c51c`)
- **Roster merging (`web/sync/merge.js`, `packages/sync/src/merge.ts`):**
  - Added `cleanPeople` and `mergePeople`: merges per `personId` (latest `updatedAt` wins), supports `{ removed: true, updatedAt }` tombstones pruned after 30 days, and clamps any `updatedAt` more than 1 day ahead of `now` back to `now`.
- **Sync client (`web/sync/client.js`, `packages/sync/src/index.ts`):**
  - Whole-page room `seal`s (`share`, `syncRoom`) carry and merge `people`; `join` preserves existing `people`; view-only `seal`s omit `people`.
  - Shared-line `readRoom`, `carry`, and `keepRoom` carry existing `people` so owner edits never drop collaborator names.
  - Per-room `personId` syncs through account settings as `person.<room>` (written as `0` when a link ends, matching `link.<id>`). Two devices on one account settle deterministically (account's existing id wins; if created concurrently, the smaller id wins) and tombstone the given-up id.
  - Checked `host.page(id)` at the start of every `syncRoom` retry so deleting a page mid-sync cleanly ends/leaves the link without crashing.
  - Older clients (e.g. 2.18) that write without `people` do not break; newer devices put their names back on the next sync.
- **UI (`apps/web/src/shell/page.tsx`, `apps/web/src/platform/ui/sync-settings.tsx`):**
  - Shared pages show a quiet **Add your name** button beside the title until a name is set; clicking opens an inline input and disappears once saved.
  - **Settings → Sync** adds a **Your name** field backed by `settings.displayName` (syncs with the account, never taken from email; kept locally without an account).

### Step 3: Presence (`0ccb9f7`, review fixes `530c51c`, `b1c049b`)
- **Server (`apps/edge/src/index.ts`, `apps/edge/src/do/room.ts`):**
  - `GET /api/config` advertises `presence: true` (omitted cleanly on self-hosted `server/server.mjs`).
  - `RoomDO` broadcasts `{ t: "peers", count }` on `rooms` socket join and `{ t: "peers", count, left }` on close/error.
  - `RoomDO` relays encrypted `{ t: "here", data }` frames as `{ t: "here", from, data }` only when `peers > 1`, with zero SQLite writes, enforcing a 4 KB max frame size (`413`), ~1/sec per-socket rate limit (`429`, 900ms server window vs 1050ms client throttle to avoid transit jitter), and rejecting `views` sockets (`403`).
- **Client encryption & presence manager (`web/sync/client.js`, `apps/web/src/platform/presence.ts`, `apps/web/src/platform/presence-line.ts`, `apps/web/src/platform/sync.ts`):**
  - `Sync.sealHere` / `Sync.openHere` encrypt with AES-256-GCM using the room key `k` and AAD `"here|" + roomId`.
  - Sends `here` only when `peers > 1` and visible, throttled to ≤ 1/sec, resending when newcomers join.
  - Sends encrypted `{ personId, away: true }` when switching away from a page, hiding the tab (`visibilitychange`), or `pagehide`; receivers remove that peer immediately, and returning sends `here` again even if the line is unchanged.
  - Ignores own `personId` from another of your devices and deduplicates multi-device peers to one pill per person.
  - `resolvePeerLine` locates lines across moves and brief edits (`Merge.score`) and returns `-1` when deleted so no stale mark remains.
- **UI (`apps/web/src/shell/page.tsx`, `apps/web/src/editor/Ledger.tsx`, `apps/web/src/editor/ledger.css`):**
  - Active remote collaborators appear as coloured pills beside the page title and as a quiet coloured vertical bar, soft tint, and compact name badge on their line in `.lg-under`/`.lg-over` without shifting text or covering controls on the right.
  - View-only links never display presence pills or marks.

### Step 4: `@mentions`
- **Parsing, tokens & legacy key migration (`packages/core/src/text.ts`, `parse.ts`, `tokens.ts`, `links.ts`, `state.ts`, `types.ts`, `index.ts`, mirrored in `web/app.js`):**
  - Added `MENTION_RE = /(^|[\s(])@(\p{L}[\p{L}\p{N}_-]*)/gu`, `mentionsOf`, `stripMentions`, and `keyPart`. Ignores `Email @ 20` size separators, email addresses (`bob@example.com`), inline code, code blocks, URLs, and wiki/Markdown links.
  - Stripped `@mentions` when computing task/group keys (`parseLines`) and resolving linked steps (`norm`, `linkedStep`), while keeping `@name` visible in the line/timer title (e.g. `Call @sam - 15m`) and keeping mention-only lines non-empty (`@sam`).
  - Extended `tidyKey` / `tidyDocKeys` / `tidyKeys` (called on boot, `migrate()`, `core.replace()`, and `rows()`/`view()`/`summary()`) so existing `doc.progress`, `took`, `folded`, `zoom`, and `run` keys containing `@name` fall back and migrate cleanly without losing logged pomodoros (using `Math.max` when both keys exist).
  - Emits `hl-mention` tokens (`data-m`) in both `packages/core` and `web/app.js`; rendered as subtle warm chips in `.hl-mention` (`apps/web/src/editor/ledger.css`, `web/styles.css`, `apps/web/src/editor/decorate.ts`, and `apps/web/src/shell/line.tsx`) including on view-only links where presence stays hidden.
- **Handles, collisions, unread badges & local notifications (`apps/web/src/platform/mentions.ts`, `presence-line.ts`, `sync.ts`, `device.ts`, `index.ts`, `mac.ts`):**
  - `resolveMentionPeople` derives deterministic lowercase handles from named collaborators in `client.people(docId)` sorted by `personId`, excluding unnamed/removed guests and resolving collisions as `@sam`, `@sam-2`, `@sam-3`.
  - `findNewMentions` detects newly introduced lines mentioning your handle on remote sync (buffered in `sync.ts` until `client.sync()` finishes merging the latest room `people` roster), ignoring local edits, initial joins, line shifts, edits to lines that already mention you, code blocks, emails, and links.
  - When mentioned while on another page or with the tab hidden, marks the page unread (`platform.mentions`) and fires a local `Notification` (`Mentioned on <page>`, clean line preview, tag `dynadoro-mention-<roomId>`, clicking opens the page). Opening or returning to the page clears the badge.
- **Autocomplete & sidebar UI (`apps/web/src/editor/controller.ts`, `Ledger.tsx`, `KeyRow.tsx`, `gestures.ts`, `apps/web/src/shell/page.tsx`, `side-row.tsx`, `tree.tsx`, `plan-rows.tsx`, `sidebar.tsx`, `sheets.tsx`, `phone.tsx`):**
  - Typing `@` (after start-of-line, whitespace, or `(`) suggests named collaborators with colour dot and display-name hint, filtering by handle or name and inserting `@handle ` on pick (also fixed `gestures.ts` so clicking an autocomplete popup hanging below the last line isn't intercepted by `c.focus("end")`).
  - Displays a quiet `@` mention badge on sidebar page rows, pinned rows, collapsed folders, collapsed `Other plans`, the folded sidebar rail, and the phone Pages button/sheet until opened.

## What was tested and results

| Suite | Command | Result |
|---|---|---|
| Type checks | `bun run check-types` | Passed (5/5 packages) |
| Lint | `bun run lint` | Passed (0 warnings, 0 errors across 229 files) |
| Classic JS syntax | `node --check web/app.js && node --check web/sync/client.js && node --check web/sync/merge.js` | Passed |
| `@dynadoro/core` unit | `bun run --cwd packages/core vitest run --maxWorkers=4` | Passed (16/16 files, 160/160 tests, including new `mentions.test.ts` 7/7, `shipped.test.ts`, and `page.test.ts` oracle) |
| `@dynadoro/sync` unit | `bun run --cwd packages/sync test` | Passed (3/3 files, 109/109 tests) |
| `@dynadoro/edge` Worker/DO | `bun run --cwd apps/edge test` | Passed (11/11 tests, including `ver` with `data`, `peers`, `here` relay, 429/413/403 limits, zero SQLite writes) |
| `apps/web` unit | `bun run --cwd apps/web test` | 19/20 files, 157/158 tests passed. 1 pre-existing failure: `src/platform/test/clock.test.ts:34` expects uppercase `[AP]M` while this Mac's locale formats lowercase `pm` (verified identical on `main`). Includes `mentions.test.ts` (8/8), `shared-view.test.ts` (4/4), `presence.test.ts` (5/5), and `ws-sync.test.ts` (4/4). |
| Sync suite (plain) | `node tests/sync.test.mjs` | Passed (128/128 passed, 6 Redis-only skipped). |
| Sync suite (`STORE=edge`) | `STORE=edge node tests/sync.test.mjs` | 126/128 passed in full run (`seed 32676` flaked on `2.12` and `2.10` under Wrangler load); immediate re-run of `STORE=edge node --test --test-name-pattern="and a Mac on 2\.(10|12):"` passed 3/3 (0 fail). |
| Playwright e2e (collab + editor-live) | `bun run --cwd apps/web e2e e2e/collab-step1.spec.ts e2e/collab-step2.spec.ts e2e/collab-step3.spec.ts e2e/collab-step4.spec.ts e2e/editor-live.spec.ts --project=desktop --project=phone` | Passed (23 passed, 15 desktop-only skipped on phone, 0 failed). Step 4 verified unnamed guest exclusion, `@sam`/`@sam-2` collisions, `Email @ 20` & email ignore, editor + view-only chips (presence hidden on view-only), sidebar badge + local notification on another page, and badge clear on open. |
| Playwright e2e (full) | `bun run --cwd apps/web e2e --workers=2` | 531 passed, 296 skipped, 5 failed: 4 are `dates.spec.ts:66` (`Ahead` Week view dark/light on desktop/phone — pre-existing on `main` when run on Sunday Jan 3 2027 because `today + 3` falls in next Mon–Sun week); the 1 collab failure (`[phone] collab-step3.spec.ts` clicking hidden sidebar button) was fixed in `b1c049b` and re-verified passing on both `phone` and `desktop` (2/2). |

## Screenshots

### Presence (pills and quiet line mark)
- Desktop dark: `docs/handoff/36-collab/presence-desktop-dark.png`
- Desktop light: `docs/handoff/36-collab/presence-desktop-light.png`
- Phone dark (390×844): `docs/handoff/36-collab/presence-phone-dark.png`
- Phone light (390×844): `docs/handoff/36-collab/presence-phone-light.png`

### Mentions (autocomplete, chips, view-only, sidebar badge)
- Autocomplete (dark): `docs/handoff/36-collab/mentions-autocomplete-dark.png`
- Editor chips (desktop dark): `docs/handoff/36-collab/mentions-chips-desktop-dark.png`
- Editor chips (desktop light): `docs/handoff/36-collab/mentions-chips-desktop-light.png`
- View-only chips, presence hidden (light): `docs/handoff/36-collab/mentions-viewonly-light.png`
- Sidebar mention badge (desktop dark): `docs/handoff/36-collab/mentions-badge-desktop-dark.png`

## What wasn't tested / done

- Step 5 (`bells`) is not started yet; stopping here for Claude's review of Step 4 per `docs/handoff/36-collab-2.md`.
- Real Durable Object duration (GB-s) billing under load cannot be measured without deploying to the test Worker (left open).
- Native Mac WKWebView runtime test (per brief, `./build.sh --install` was not run and `~/Library/Application Support/Tempo/` was not touched).

## Notes & open questions

- **DO duration (GB-s):** Still open until deployed and measured on the test Worker.
- **Rate-limit jitter margin:** Client presence throttle is set to `1050ms` (stamped on send) and `RoomDO` rate-limit window is `900ms`, preventing legitimate 1/sec updates from hitting `429` due to WebCrypto or network jitter.
- **E2E `dates.spec.ts` & `clock.test.ts`:** Both pre-existing failures on `main` (Sunday week boundary in `dates.spec.ts`, lowercase `pm` locale in `clock.test.ts`) were left untouched as out of scope.
