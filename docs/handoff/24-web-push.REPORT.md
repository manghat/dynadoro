# 24 · Web push: report

A phone now rings at a block's end with the app closed, through Web Push, with or without an account. It's proven against stand-ins for the push services, Vercel Queues and Redis. **It hasn't been tried on a real phone, with a real push service or on Vercel.**

## To merge it
- **`wn-push`** has what the brief gave me: `server/push.mjs`, its lines in `server/server.mjs` and `api/index.mjs`, `tests/push.test.mjs`, `platform/push*`, `platform/test/push.test.ts`, and `server/README.md`. On its own it changes nothing people see.
- **`wn-push-wiring`** is one commit on top, in files the brief didn't give me. I asked the lead and had no answer by the time I finished, so it's kept apart. Push does nothing without it:
  - `api/ring.mjs` and the trigger in `vercel.json`. A function with a queue trigger is private, so it can't be `api/index.mjs`.
  - `platform/index.ts`, `sw.ts`, `sound.ts` (`audible()`) and `ui/device-settings.tsx`: turning it on, the tap, the switch.
  - `site/privacy.html`: a section on what the server sees. Change its date when it ships.
  - `apps/web/e2e/push.spec.ts`.
- `web-next` has moved since I branched. I haven't merged it, as the lead hasn't said to.

## What's built
- **The app** sends the next block ends (up to 40, 20 hours ahead) when a timer starts, and replaces or removes them on pause, +5, finish, end or an edit. Reopening the app sends nothing if nothing changed.
- **The server** sends each at its time. A restart of a self-hosted one loses nothing.
- **The words** are encrypted with a key that stays in this browser's database and can't be read out, even by the page. They're padded, so their length says little.
- **One ring.** The service worker asks the open pages first. If one rang, it stays quiet; a frozen page doesn't answer, and then it rings. On iPhone and Safari, which take pushes away from an app that shows nothing, it's shown without a sound.
- **Settings, This device** says whether a closed app rings here, and has a switch.

## Decisions, and why
- **Vercel Queues**, called over HTTP. Delays are in whole seconds, up to 7 days. Vercel Schedules start 1 to 15 minutes late. Workflows would need a dependency.
- **One message waits per timer, and each ring sets off the next.** A plan of 20 blocks costs one send to change, not 20. Records are only ever replaced whole, so a late message finds it's out of date and does nothing.
- **`GET /api/push`** gives the server's public key, or null when it's off. `/api/config` is untouched.
- **An account's devices share one timer name**, made from the account key, so the one that takes over replaces the last one's rings. The server can't tell whose it is from the name.
- **The Mac app knows nothing about pushes**, so before ringing, a closed phone looks at the account's copy (3 Redis commands). If a Mac has taken over, it stays quiet and takes back the rest.
- **Rings stop where a block would wait for you**, and say "Ready when you are".
- **A wrong clock on the phone** is allowed for: the app sends its own time along.
- **On by default** once someone allows notifications.

## Found while testing
- Long titles in Hindi or Japanese passed the server's size limit and would never have rung. They're now cut by bytes.
- Tapping a notification with the app closed opened a blank page. Fixed, in the wiring commit.

## Tested
| Run | Result |
|---|---|
| `tests/push.test.mjs`, on files and on Redis with Queues: timing, replacing, taking over, dead subscriptions, a failing push service, restart, double delivery, limits, bad input, command counts, the RFC 8291 example | 24 passed |
| `tests/sync.test.mjs`, unchanged | files: 30 passed, 4 skipped; Redis: 34 passed |
| `bun run test` with the wiring | web 82 (16 are push), sync 107, core 40 |
| `push.spec.ts` and `platform-app.spec.ts` on the real build, Chromium | 13 passed |

`check-types` and `lint` are clean. `push.spec.ts` needs a full Chromium, since Playwright's small one refuses notifications; the command is at the top of the file. The Redis run of the sync tests was before the last small change to `push.mjs` (the first message goes without a dedupe key); the others were after it.

First load is 271.9 KB gzipped with the wiring, over the 250 KB budget, as it was before. I didn't measure this branch without push.

## Not tested
- Any real phone: iPhone from the Home Screen, Android, a phone on silent or saving battery.
- Google's, Apple's, Mozilla's and Microsoft's real push services.
- Real Vercel Queues. The docs give delays in seconds but promise no accuracy, so "within a few seconds" needs measuring on a preview.
- Firefox and Safari.
- I didn't run `./build.sh --install`: nothing in `web/` or `mac/` changed, and it would put this branch's build over the app the owner uses.

## Known limits
- If another device edits the running plan while the phone is closed, the phone still rings at the old time.
- A timer started on the Mac doesn't ring a closed phone.
- On iPhone, a ring that no longer applies still shows a silent "Your timer has changed since."
- With no signal, a ring waits up to 10 minutes, then is dropped. One over a minute late says when the block ended.
- Vercel ties a waiting message to the deployment that sent it, so deleting an old deployment drops its rings.

## For the owner
The steps, cost and limits are in `server/README.md` under "Push": one key to make, and Queues, which is in public beta. Nothing has been set up on Vercel.

1. Is on by default right? Someone with no account who allows notifications then sends our server the times their blocks end. Settings and the privacy page say so.
2. Should the next Mac release take back a phone's rings itself? It would save the check above, and the silent notice on iPhone.
