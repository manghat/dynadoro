# 35 · Phases 1 & 2 docs and privacy check

Updated the docs and site files in `ux/mac-editor` (uncommitted; no push, deploy, release, or key operations; `tests/`, `apps/`, `mac/`, and `dist/` untouched).

## Files changed
1. **`site/privacy.html`** — Added **Ringing when the app is closed** after **Signing in and sync**; kept the Upstash/Vercel note intact (due to come out around 16 Jan 2027). Every claim in the new section was verified against `apps/edge/src/do/push.ts`, `apps/edge/src/index.ts`, `apps/edge/src/push-crypto.ts`, `apps/web/src/platform/push-words.ts`, `apps/web/src/shell/settings.tsx`, and `apps/web/src/platform/ui/device-settings.tsx`.
2. **`site/index.html` (line 112)** — Updated the "Is it Electron?" FAQ answer for 2.17: *"No. The Mac app is Swift around the system’s own WebKit, running the same editor as the web app. The app is about 6 MB."* (No unmeasured download size stated.)
   - **Deploy gate:** This change **must go live only with 2.17** (do not deploy `site/index.html` before 2.17 is released).
3. **`docs/SYNC.md`** — Added **Turning PushDO on and off (Cloudflare)** under `State of the build`, ordered safely:
   - Build and deploy the site with the new `site/privacy.html` first (`apps/edge/build-site.sh`, `bunx wrangler deploy --env=""`), verify `/privacy` shows the new section, then generate and set `PUSH_KEY` last (`node server/push.mjs`, `bunx wrangler secret put PUSH_KEY --env=""`), explicitly noting the owner runs the key commands in their own terminal, never in a chat.
   - Documented turn-off via `bunx wrangler secret delete PUSH_KEY --env=""` (in the owner's own terminal) and optional privacy-page cleanup.
4. **`docs/WEBAPP.md` (lines 12, 19, 82)** — Updated the stale statements that `web/`/`mac/` were unchanged and that payments, menu bar styles, and the pages folder were not in `apps/web`.
5. **`docs/REALTIME_SYNC.md`** — Updated lines **16** and **117** to note the real launch time (~430–440 ms / 442 ms median visible) beside the old `<250ms` target, plus sections **1.6**, **2.3**, **2.4**, and the **Phase 1 & 2 checklists** (Phase 3 untouched):
   - **Ticked (with proof cited):** Phase 1 hibernating notify-only WS; Phase 1 token transport & logout revocation; Phase 2 `build.sh` default/`--classic`; Phase 2 `~/Dynadoro` default + cloud warning + preserving `state.folder`; Phase 2 owner install with backup.
   - **Left unticked for Claude's verification:** `tests/sync.test.mjs` & `tests/billing.test.mjs` against Wrangler; production `PushDO` (pending `PUSH_KEY` + real-phone test); shipped Mac apps against Worker; bundle/launch/idle CPU row; `window.Tempo` hooks.

## Remaining notes / discrepancies
1. **Deploy ordering:** `site/index.html` line 112 must go live **only with 2.17**; `site/privacy.html` should deploy before (and be verified live on `/privacy` before) the owner runs `wrangler secret put PUSH_KEY --env=""`.
2. **View-only links still poll:** `RoomDO` supports `kind=views` WebSockets (`apps/edge/src/index.ts`, `apps/edge/src/do/room.ts`), and `docs/REALTIME_SYNC.md` section 1.5 mentions WS for view-only links, but `apps/web/src/shell/shared-view.tsx` still polls every 2–4 s via `platform.look()` and `apps/edge/test/edge.test.ts` does not test `kind=views` WS.
3. **Minor `PushDO` storage detail:** `PushDO.dropPlan()` (`apps/edge/src/do/push.ts`) runs `DELETE FROM push_plan` + `deleteAlarm()` (removing all times and endpoint data) rather than `ctx.storage.deleteAll()`, leaving an empty SQLite table in the DO. Not a privacy issue, just worth knowing for DO storage hygiene.
4. **`apps/web/src/platform/test/ws-sync.test.ts`:** Tests `hello` triggering `round()` on reconnect, not specifically a `{ t: "ver", version }` frame triggering `round()` (the `ver` → `round()` handler is at `apps/web/src/platform/sync.ts` lines 205–207, and server-side `{ t: "ver" }` broadcast is tested in `apps/edge/test/edge.test.ts`).

---

## Review of Claude's diff (`tests/`, `wrangler.jsonc`, `docs/REALTIME_SYNC.md`)

### 1. Does anything in `tests/edge-server.mjs`, `tests/edge-clock.mjs`, or `git diff tests/` make a test pass that the real Worker would fail?
**No.** Every HTTP request goes unmodified through the real Worker inside `wrangler` `unstable_dev`, and status codes, headers, and bodies pass straight back (errors surface loudly as `599`). Specific checks:
- **`tests/edge-clock.mjs`:** Propagates the test runner's `Date.now` offset across the Miniflare process boundary; does not alter Worker logic.
- **`tests/edge-server.mjs`:**
  - `fileOf()` reproduces Miniflare's internal DO SQLite filename hash (`SHA-256` + `HMAC-SHA256`) only for `stored()`/`list()` inspection. If Miniflare ever changes that naming scheme, `spied()` in `tests/sync.test.mjs` will fail loudly rather than false-pass.
  - Dummy `site/app/index.html` only satisfies Wrangler's static assets binding (note: `build-site.sh` and `_headers` CSP aren't exercised by this adapter).
  - `edit()` in `billing.test.mjs` updates D1 directly and restarts the Worker, clearing in-memory caches (`knownAllowed`, `knownSessions`) as expected.
- **`tests/billing.test.mjs` (`skip: onEdge` on `"half the keys"`):** Accurate — `apps/edge/src/billing.ts` lines 42–43 throw the same error per request (`500`) instead of at startup. Minor note: nothing in `billing.test.mjs` or `edge.test.ts` asserts that `500` on half-configured Polar keys on edge.
- **`tests/sync.test.mjs`:** Adding `'v2.16'` to `OLD` runs the real `v2.9.4`, `v2.10`, `v2.12`, and `v2.16` JS sync clients against `STORE=edge`.

### 2. Is any ticked row in `docs/REALTIME_SYNC.md` claiming more than its proof?
- **Phase 1 row 1 (`[x]` `sync.test.mjs` + `billing.test.mjs` against local Wrangler):** Accurate and transparent — explicitly names the 6 Redis-only tests, the skipped `"half the keys"` test, and that it ran locally rather than against the deployed test Worker. (Subject to the final rerun finishing green.)
- **Phase 1 row 2 (`[x]` hibernating WS):** Holds up, with two minor caveats already noted above (`0 GB-s` idle duration is proven structurally by `acceptWebSocket` + `setWebSocketAutoResponse` + no `setInterval`, not metered locally; `ws-sync.test.ts` tests `hello` → `round()` rather than `ver` → `round()`, though `sync.ts` L205–207 handles `ver`).
- **Phase 1 row 3 (`[x]` token transport & logout revocation):** Literally true of the code, **but** with `invocation_logs: true` on Cloudflare, `Sec-WebSocket-Protocol` leaks the session token into logs (see #3 below) — so disabling `invocation_logs` is required for token transport to be safe in production.
- **Phase 1 row 5 (`[x]` shipped Mac apps):** Holds up — accurately states it tested the sync code of `2.9.4`, `2.10`, `2.12`, and `2.16` in `STORE=edge` plus the owner's live `2.16` on 2 Jan 2027.
- **Phase 2 row 3 (`[ ]` `window.Tempo` hooks — unticked):** Small doc catch: the note cites `(docs/handoff/34-mac-editor.REPORT.md; the folder rename in 35-phase-1-2.REPORT.md)`, so Claude's Finder folder rename (and idle CPU / `STORE=edge`) findings still need to be written into `35-phase-1-2.REPORT.md` so that citation isn't dangling.

### 3. Security finding confirmed: `invocation_logs: true` + `Sec-WebSocket-Protocol`
**Confirmed against `packages/sync/src/ws.ts` (lines 29–32) and `apps/edge/src/index.ts` (lines 80–89):**
- `buildWsUrl()` sends `new WebSocket(url, ["dynadoro", "bearer.<token>"])`, putting the raw 90-day session token into the incoming `Sec-WebSocket-Protocol` request header. (`sync-base.ts` L93 omits it from the `101` response header, but the incoming request header still carries it.)
- Cloudflare's default invocation-log header redaction matches header names (`authorization`, `cookie`, etc.), not `sec-websocket-protocol`, so `invocation_logs: true` records live session tokens for up to 7 days. While vault contents remain E2E encrypted, a leaked token allows reading email/plan, downloading ciphertext, overwriting the vault, or calling `DELETE /api/account`.
- **Recommendation:** Set `"invocation_logs": false` (keeping `"enabled": true` for explicit `console.error` logs) in `apps/edge/wrangler.jsonc` with a comment explaining why, so nobody re-enables it later — and ensure the live Worker is deployed with that setting (or toggled off in the dashboard) promptly. Longer term, moving WS auth to a first-frame auth message or single-use short-lived WS ticket would eliminate tokens from handshake headers entirely.

## Checks against the Worker and in the Mac app
- **Sync and payment suites on the real Worker** (`STORE=edge`, new: `tests/edge-server.mjs`, `tests/edge-clock.mjs`). Results are in `docs/REALTIME_SYNC.md`. No change to the server was needed.
- **Idle CPU**: a test copy of the 2.17 build, 20 lines, nothing running, 40 seconds after 42 seconds to settle: 0.20% of one core in front, 0.17% hidden. In the first half minute after launch it's about 1%.
- **A folder renamed in Finder while the app runs**, in front and hidden: the page follows, nothing doubled, the same after quitting.
- **⌃⌥Space** in the installed app: pressed by the owner, works.
- **Not checked**: ringing on a real phone. It stays off, so its privacy section (section 6 of report 34) was taken back out of `site/privacy.html` until it's turned on.
