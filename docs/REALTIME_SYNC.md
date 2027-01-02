# Dynadoro Real-Time Sync, Cloudflare Edge & Single-Editor Plan

Three-phase plan to:
1. Move hosted sync off Vercel and Upstash Redis onto **Cloudflare Workers + D1 + Durable Objects** with instant `ver` notifications over read/notify-only hibernating WebSockets, keeping `web/sync/merge.js` as the merge engine.
2. Unify the Mac app (`mac/main.swift`) onto **`apps/web` (CodeMirror 6)** **Done: the default since 2.17** (Jan 2027); `./build.sh --classic` still builds the old editor from `web/`.
3. **ON HOLD:** End-to-end encrypted real-time collaborative editing and live cursors with Yjs, to be trialled on whole-page live links only once explicitly approved and after designing around concerns A–E below.

---

## Guiding Constraints

- **Zero-knowledge E2E encryption (`docs/SYNC.md`):** The server never decrypts page text, settings, or any future real-time payloads. All encryption and decryption use AES-256-GCM on the client with the account key or link key.
- **Local-first & offline-first:** Every feature works without an account or network. On macOS, `.md` files in the user's pages folder remain the source of truth; the default Mac pages folder is local `~/Dynadoro` (iCloud Drive is dropped as the default sync route; cloud-synced folders trigger a warning but remain allowed, and any existing `state.folder` stays untouched). `~/Library/Application Support/Tempo/state.json` is backed up before any migration.
- **Backwards compatibility:** Existing HTTP routes (`/api/vault`, `/api/rooms/:id`, `/api/views/:id`, `/api/auth/*`, `/api/push`, `/api/billing/*`) remain 100% backwards-compatible so shipped Mac apps continue syncing seamlessly during and after migration.
- **Self-hosting stays intact:** `server/server.mjs` remains MIT-licensed and runnable with one Node process for self-hosters.
- **Lean Mac app:** Keep `Dynadoro.app` around ~5–6 MB on disk, cold launch under ~250ms *(original target; measured ~430–440 ms — 442 ms median visible in `docs/handoff/34-mac-editor.REPORT.md`, since macOS + WebKit take ~295 ms before editor code runs)*, and idle CPU near 0%.

---

## Architecture Overview (Phase 1)

```text
  Mac (WKWebView) ──┐
  Web / PWA ────────┼──▶ Cloudflare Worker (edge router + static /app/ & site/)
  Phone PWA ────────┘       │
                            ├── D1 (accounts, Google identities, sessions,
                            │       auth codes, Polar billing/trials, rate limits)
                            │
                            ├── VaultDO (1 per account, SQLite + WS Hibernation)
                            │     • REST: GET/PUT /api/vault (backwards-compatible, version CAS)
                            │     • WS: read/notify-only (hello, ver, ping/pong; no WS writes)
                            │     • Merge engine stays web/sync/merge.js (no deltas table)
                            │
                            ├── RoomDO (1 per live link or view-only link, SQLite + WS)
                            │     • REST: POST/GET/PUT/DELETE /api/rooms|views/:id
                            │     • WS: read/notify-only (hello, ver, ping/pong; no WS writes)
                            │     • DO Alarm: 30-day idle expiry cleanup
                            │
                            └── PushDO (1 per active timer subscription, SQLite + Alarms)
                                  • Replaces Vercel Queues with native DO Alarms
                                  • Sends RFC 8291/8292 encrypted Web Push when due
```

---

## Phase 1: Cloudflare Workers + D1 + Durable Objects (Instant Sync)

**Goal:** Move off Vercel and Upstash Redis (~$5/mo at 1,000 DAU), drop sync latency from polling intervals to about half a second via instant `ver` notifications (measured on the test server from the owner's Mac, Jan 2027: the other device has the words in 0.5s, 0.8s at worst), and replace Vercel Queues with `PushDO` Alarms—while keeping `web/sync/merge.js` and every REST route intact.

### 1.1 Workspace layout
Add a workspace package `apps/edge` (Wrangler + TypeScript):
- `apps/edge/wrangler.jsonc` — Worker config, D1 binding (`DB`), Durable Object bindings (`VAULT_DO`, `ROOM_DO`, `PUSH_DO`) with `new_sqlite_classes`, static assets binding (optional if moving `site/` off Vercel too).
- `apps/edge/src/index.ts` — HTTP router + WebSocket upgrade handler (`/ws`).
- `apps/edge/src/auth.ts` — Port of Google OAuth (`/api/auth/google`, `/api/auth/callback`, `/api/auth/redeem`, `/api/auth/logout`, `/api/account`) backed by D1, including session revocation on logout.
- `apps/edge/src/billing.ts` — Port of `server/billing.mjs` (Polar API v`2026-10`, trials, grace period, webhooks) backed by D1.
- `apps/edge/src/do/vault.ts` — `VaultDO` (encrypted vault snapshot + version CAS + read/notify-only hibernating WebSockets).
- `apps/edge/src/do/room.ts` — `RoomDO` (live links & view-only links, owner-hash check, 30-day expiry via DO Alarm + read/notify-only hibernating WebSockets).
- `apps/edge/src/do/push.ts` — `PushDO` (port of `server/push.mjs` RFC 8291/8292 Web Push + native DO Alarms replacing Vercel Queues).

### 1.2 D1 Schema (`apps/edge/migrations/0001_init.sql`)
Stores only non-content metadata (identical privacy footprint to `server/server.mjs`):
- `accounts(id PRIMARY KEY, identity UNIQUE, email, created_at)`
- `sessions(token_hash PRIMARY KEY, account_id, seen_at)` — indexed on `account_id` (avoids full scans); logout deletes the session row and closes any active WebSockets for that session.
- `auth_codes(code_hash PRIMARY KEY, account_id, challenge, until)`
- `plans(account_id PRIMARY KEY, trial, paid, renews, due, customer, asked)`
- `trials(identity PRIMARY KEY, trial, expires_at)`
- `server_meta(key PRIMARY KEY, value)` (HMAC signing secret)

### 1.3 Durable Object SQLite Schema

**`VaultDO` (keyed by `account.id`)** and **`RoomDO` (keyed by `kind:roomId`)** store only the `snapshot` table in Phase 1. There is **no `deltas` table** in Phase 1; `web/sync/merge.js` stays the merge engine.

```sql
-- Latest full encrypted snapshot (100% backwards-compatible with REST /api/vault & /api/rooms|views)
CREATE TABLE IF NOT EXISTS snapshot (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  data       TEXT NOT NULL,     -- base64url AES-256-GCM blob
  version    INTEGER NOT NULL,
  owner_hash TEXT,              -- views/rooms only (SHA-256 of owner secret)
  used_at    INTEGER NOT NULL
);
```

### 1.4 WebSocket Scope, Hibernation & Auth Rules (Mandatory)
Phase 1 WebSockets are strictly **read/notify-only** and use the Durable Object Hibernation API:
1. **Hibernation API only:** Accept connections with `this.ctx.acceptWebSocket(server, tags)` and store per-socket metadata via `ws.serializeAttachment(...)`. Never use `setInterval` or unawaited timers inside a DO.
2. **Minimal frame set (`hello`, `ver`, `ping`/`pong`):** Phase 1 has no `y_update`, `cursor`, `awareness`, `join`, `peers`, or WebSocket `snapshot` frames.
3. **No socket writes:** No incoming WebSocket frame may write to SQLite or mutate vault or room state. All writes continue to go through REST `PUT` routes.
4. **Safe token transport & logout revocation:** Session tokens are sent only in the `Authorization` header or `Sec-WebSocket-Protocol` (never in URL query strings). Logging out revokes the session in D1 and closes matching open WebSockets.

### 1.5 Phase 1 Client Upgrade (Instant Sync via `ver` Notifications)
Update `packages/sync` and `apps/web/src/platform/sync.ts` (keeping `web/sync/merge.js` as the merge engine):
- Add a lightweight WebSocket listener (`wss://<server>/ws`) authenticating with the existing session token (`Authorization` or `Sec-WebSocket-Protocol`, never query strings) or room ID for live/view-only links.
- Exchange `hello` on connect and `ping`/`pong` for keepalive.
- When `VaultDO` or `RoomDO` handles a REST `PUT`, it immediately broadcasts `{ t: 'ver', version }` to all other open sockets on that DO.
- Receiving `{ t: 'ver', version }` triggers an immediate `round()` in `createSyncControl`, replacing active polling while connected (polling remains only as a fallback when the socket is offline).
- All REST routes stay 100% backwards-compatible for existing clients.

### 1.6 Zero-Downtime Cutover from Vercel + Upstash
1. **Test Worker & local checks:** Deployed `dynadoro-edge-test` (`--env test` in `apps/edge/wrangler.jsonc`); `apps/edge/test/edge.test.ts` passes against local Wrangler (`miniflare`). The full `tests/sync.test.mjs` and `tests/billing.test.mjs` suites pass against local Wrangler too (`STORE=edge`).
2. **Data migration (done 2 Jan 2027, `a7bccb5`):** Ran `scripts/migrate-upstash-to-cf.ts` (via `scripts/copy-live.sh` and `scripts/practice-copy.sh`) to copy `accounts`, `identities`, `sessions`, `plans`, `trials`, `vaults`, `rooms`, and `views` from Upstash Redis into D1 and DOs, verifying every record's version and content hash via `/api/internal/migrate/verify`.
3. **Live routing cutover (done 2 Jan 2027, `a7bccb5`, `3bfcb7f`):** `www.dynadoro.app` serves the site, `/app/`, `/api/*`, and `/ws` directly from the Cloudflare Worker (`dynadoro-edge`), with `dynadoro.app` redirected to `www` in Cloudflare. `vercel.json` forwards `/api/*` on the old Vercel address to Cloudflare so any client still hitting Vercel cannot split data.
4. **Still pending:**
   - Enable `PushDO` on `dynadoro-edge` (`PUSH_KEY` secret + deploy with `site/privacy.html` + real-phone closed-app check; exact steps in `docs/SYNC.md`).
   - Keep Upstash read-only and Vercel intact until around **16 Jan 2027** (14-day rollback window), then decommission Upstash and Vercel Queues and remove the temporary Upstash/Vercel note in `site/privacy.html`.

### 1.7 Phase 1 Cost Guardrail
| Scale | Normal Usage (~400 WS notify msgs/user/day, 0 WS SQLite writes) |
|---|---|
| **1,000 DAU** | **~$5 / mo** |
| **10,000 DAU** | **~$16 / mo** |

---

## Phase 2: Unify the Mac App onto `apps/web` (done, the default since 2.17)

What follows is the plan as written, when it was opt-in. How it is now: docs/WEBAPP.md "In the Mac app".

**Goal:** Run `apps/web` (CodeMirror 6 + React + `@dynadoro/core`) inside `mac/main.swift` behind an opt-in `./build.sh --unified` flag while `web/` remains the default bundle until dogfooded, keeping `Dynadoro.app` lean (~5–6 MB, <250ms launch target — measured ~430–440 ms / 442 ms median visible, ~0% idle CPU).

### 2.1 Native `WKURLSchemeHandler` in `mac/main.swift`
Because Vite's `apps/web/dist` uses ES modules (`<script type="module">`), `WKWebView` blocks `file://` module loads due to CORS:
- Add `AppSchemeHandler: NSObject, WKURLSchemeHandler` in `mac/main.swift` serving `Resources/app/` over `dynadoro-app://local/` with proper MIME types (`text/html`, `text/javascript`, `text/css`, `font/woff2`, `audio/mp4`, `image/png`).
- Register it on the shared `WKWebViewConfiguration` for both the main window (`dynadoro-app://local/index.html`) and menu bar popover (`dynadoro-app://local/index.html?view=pop`).

### 2.2 Mac Platform Adapter (`apps/web/src/platform/mac.ts`)
`apps/web/src/platform/index.ts` isolates storage, clock, sound, files, and updates behind `Platform` / `ShellHost` (`apps/web/src/shell/ports.ts`). Add a Mac branch when `window.webkit?.messageHandlers` is present:
- **Startup hydration:** Read `window.__TEMPO_STATE__` and `window.__TEMPO_DISK__` synchronously on boot (instead of IndexedDB), running `migrate()` and disk Markdown merge using `@dynadoro/core`'s `fromMarkdown`/`toMarkdown`.
- **Outgoing native messages:** Post `{ type: 'save', data, pages, removed, dirs }`, `{ type: 'state', ... }`, and `{ type: 'nav', ... }` to `window.webkit.messageHandlers` with the same 150ms debounce and immediate flush.
- **Incoming `window.Tempo` hooks:** Implement all callbacks expected by `mac/main.swift`: `flush()`, `command(name)`, `external(state)`, `disk(msg)`, `openShared(code)`, `importFiles(files)`, `pip(on)`, `presence(idle)`, `update(status)`.

### 2.3 Mac Pages Folder Rules & UI Parity
- **Mac pages folder defaults (implemented):** Default Mac pages folder is local `~/Dynadoro` (`defaultPagesDir` in `mac/main.swift`). iCloud Drive is dropped as the default sync route. Cloud-synced folders trigger a warning (`FolderCheck.isCloudSynced` in `mac/FolderCheck.swift` and `confirmCloudOrUse` in `mac/main.swift`) but remain allowed if chosen; any existing `state.folder` stays untouched (`setupPages`). A legacy `Tempo` folder is renamed to `Dynadoro` only when saved as `state.folder` inside iCloud Drive or `~/Documents` (`renameLegacyFolder`).
- **UI parity in `apps/web` (implemented, lazy-loaded so the web bundle stays small):**
  1. Menu bar popover (`?view=pop`) reusing CodeMirror `Ledger` and `RunCard` (`apps/web/src/shell/pop.tsx`).
  2. Pages folder settings (`Settings → Pages`: current folder, Change, Show in Finder, cloud-folder warning) (`macPagesSettings` in `apps/web/src/platform/ui/mac-settings.tsx`).
  3. Mac device & shell settings (`Settings → This device`: menu bar style/title, popover style, global hotkey `⌃⌥Space`, automatic update check & status) (`macDeviceSettings` in `apps/web/src/platform/ui/mac-settings.tsx`).
  4. Billing UI in Settings (`Settings → Sync`) (`apps/web/src/platform/ui/sync-settings.tsx`).
  5. Idle CPU optimization: `Controller.syncTicker()` in `apps/web/src/editor/controller.ts` pauses the 250 ms `setInterval` whenever `document.hidden` is true and redraws on `visibilitychange`.
  6. Map view (`apps/web/src/shell/map.tsx`, `packages/core/src/map.ts`) and floating mini timer (`apps/web/src/shell/mini.tsx`).

### 2.4 Build & Cutover Path (`build.sh`, default since 2.17)
1. Since 2.17 (`ux/mac-editor`, `a8d09c8`), `./build.sh` builds `apps/web` (`bun run --cwd apps/web build -- --base ./`) and bundles `apps/web/dist` into `Dynadoro.app/Contents/Resources/app` by default (`--unified` is accepted as a no-op).
2. `./build.sh --classic` still bundles `web/` as a fallback until 2.17 has baked in production.
3. Updating from 2.16 carries sign-in state from the old editor's web storage into `sync.json` once before the page loads (`OldSync` / `carryOldSync` in `mac/main.swift`, `docs/WEBAPP.md` "In the Mac app").
4. Dogfooded on the owner's Mac against a backed-up `~/Library/Application Support/Tempo/state.json` and real Markdown folder, and measured in `docs/handoff/34-mac-editor.REPORT.md`: ~5.6 MB app bundle; median cold launch is **~430–440 ms** (442 ms visible, 416 ms covered, vs. 535 ms classic — not under 250 ms, since macOS + WebKit take ~295 ms before editor code runs).
5. Retiring `web/` / `--classic` stays deferred until 2.17 has baked after release.

---

## Phase 3: Yjs Real-Time Editing & Live Cursors — ON HOLD

**Status: ON HOLD until explicitly approved.**

When resumed, Phase 3 will be trialled first on **whole-page live links only** (`RoomDO`) after designing around the five recorded concerns **A–E** below. None of the Phase 3 WebSocket frames (`y_update`, `y_sync_req`, `y_sync_res`, `snapshot`, `awareness`, `join`, `peers`) or the `deltas` table exist in Phase 1 or Phase 2.

### Recorded Design Concerns (Must Be Resolved Before Implementation)

- **Concern A — Duplicate seeding and double-applied edits:** Two devices seeding a `Y.Doc` independently from the same Markdown (or both applying the same cloud-synced file change) will double the text. A single canonical seed / deterministic initial state rule is required so concurrent clients do not insert duplicate content.
- **Concern B — Compaction requires `Y.encodeStateAsUpdate()`:** Compaction snapshots cannot prune `deltas` while storing only plain text plus a Yjs state vector, because a state vector contains no text content or tombstones. Compaction must persist `Y.encodeStateAsUpdate()` (alongside or convertible to plain text for backwards-compatible reads).
- **Concern C — REST `PUT` vs. `deltas` divergence:** A REST `PUT` from an older or REST-only client overwrites `snapshot` without touching `deltas`, which causes divergence for Yjs clients unless an explicit epoch or invalidation contract is designed.
- **Concern D — Shared-line dual-`Y.Doc` bridge:** Shared-line links live in both the parent page document and their own room document (`RoomDO`), requiring an explicit dual-`Y.Doc` bridge design that preserves all `docs/SYNC.md` isolation and conflict invariants.
- **Concern E — Self-hoster parity (`server/server.mjs`):** `server/server.mjs` currently has no WebSocket or delta support for self-hosters, so Yjs support must either be progressive and optional per server (falling back cleanly to REST sync) or mirrored in `server/server.mjs`.

### Provisional Scope (First Trial: Whole-Page Live Links Only)
Once concerns A–E have approved designs:
- Lazy-load `yjs`, `y-protocols`, and `y-codemirror.next` only when opening a whole-page live link.
- Keep all frames AES-256-GCM encrypted end-to-end; never persist `awareness` frames to SQLite and only emit them when `peers > 1`.
- Keep account-wide `VaultDO` sync and shared-line links on `web/sync/merge.js` until the whole-page live-link trial proves clean.

---

## Verification & Rollout Checklist

### Phase 1 (Cloudflare Workers + D1 + Durable Objects — Instant Sync)
- [x] All existing tests in `tests/sync.test.mjs` and `tests/billing.test.mjs` pass against local Wrangler; all REST routes remain 100% backwards-compatible. *(`STORE=edge node --test tests/sync.test.mjs`, and the same for billing: the real Worker under `wrangler dev`, through `tests/edge-server.mjs`. Left out: six tests about Redis itself, and “half the keys”, since a Worker has no start to fail at. Not run against the deployed test Worker, which would need pretend Google and Polar servers on the internet.)*
- [x] Read/notify-only hibernating WebSockets (`hello`, `ver`, `ping`/`pong`) trigger immediate `round()` sync on `PUT` with zero SQLite writes from WS frames; idle connections accrue 0 GB-s DO duration. *(Proven by `apps/edge/test/edge.test.ts` `"enforces notify-only WebSocket instant sync..."`, `packages/sync/test/ws.test.ts`, `apps/web/src/platform/test/ws-sync.test.ts`, `apps/web/src/platform/sync.ts` `onMessage` → `round()`, and `apps/edge/src/do/{sync-base,vault,room}.ts` using `ctx.acceptWebSocket` + `setWebSocketAutoResponse` with no `setInterval`; note view-only links in `apps/web/src/shell/shared-view.tsx` still poll.)*
- [x] Session tokens are sent only in `Authorization` or `Sec-WebSocket-Protocol` (never URL query strings), and logout revokes the D1 session and closes active sockets. *(Proven by `apps/edge/test/edge.test.ts` `"enforces notify-only WebSocket instant sync..."` — rejects `?token=` with `401` and closes open socket with `1008` on `POST /api/auth/logout` — plus `packages/sync/test/ws.test.ts`, `apps/edge/src/index.ts` `extractWsToken`, and `apps/edge/src/auth.ts` `handleLogout`.)*
- [ ] `PushDO` Alarms replace Vercel Queues and deliver encrypted Web Push when the app is closed. *(Local Wrangler / `miniflare` proven by `apps/edge/test/edge.test.ts` `"fires encrypted Web Push via PushDO Alarms and supports cancellation"` and RFC 8291/8292 tests; still off in production pending `PUSH_KEY`, `site/privacy.html` deploy, and a real-phone test with the app closed — see `docs/SYNC.md`.)*
- [x] Existing shipped Mac apps sync cleanly against the Cloudflare Worker using `web/sync/merge.js`. *(The sync code of 2.9.4, 2.10, 2.12 and 2.16, each beside a current device with random edits, in `STORE=edge`. The owner's 2.16 synced with the live Worker on 2 Jan 2027.)*

### Phase 2 (Mac Unification onto `apps/web`)
- [x] `./build.sh` bundles `apps/web/dist`; `./build.sh --classic` bundles `web/` (2.17). *(Proven by `build.sh`, commit `a8d09c8`.)*
- [ ] `Dynadoro.app` under ~6 MB (**5.7 MB**) and idle CPU ~0% when stopped (**about 0.2%** of one core, hidden or in front, once settled): both met. Cold launch <250 ms: **not met**, about 430–440 ms (`mac/bench-launch.sh`), against 535 ms for the old editor; macOS and WebKit take ~295 ms before editor code runs.
- [x] All `window.Tempo` hooks pass: `⌘Q` flush, external `.md` edit, Finder folder rename, menu bar popover, floating mini timer and the `dynadoro://` callback, in the running app (`docs/handoff/34-mac-editor.REPORT.md`; the folder rename in `35-phase-1-2.REPORT.md`). The global hotkey (⌃⌥Space) was pressed by the owner in the installed app.
- [x] Default Mac pages folder is local `~/Dynadoro`; cloud-synced folders warn but remain allowed; existing `state.folder` stays untouched. *(Proven by `mac/main.swift` `defaultPagesDir` / `setupPages` / `confirmCloudOrUse`, `mac/FolderCheck.swift`, `tests/folder-check.sh`, and the 2.16 upgrade check in `docs/handoff/34-mac-editor.REPORT.md`.)*
- [x] Installed on the owner's Mac, with a backup, before it became the default. *(Recorded in `docs/handoff/34-mac-editor.REPORT.md` and `ux/mac-editor` commit `a8d09c8`.)*

### Phase 3 (Yjs Real-Time + Live Cursors — ON HOLD)
- [ ] *(On hold)* Written design resolving concerns A, B, C, D, and E approved before any implementation.
- [ ] *(On hold)* Whole-page live link trial: two devices converge without doubled text on concurrent seed, compaction via `Y.encodeStateAsUpdate()` preserves tombstones, zero plaintext appears on the server, and `server/server.mjs` fallback works cleanly.
