# Run your own Dynadoro server

One Node process (20 or later), no dependencies, data in a folder. It serves the web app at `/app/` and the sync API. Build the app first (needs [Bun](https://bun.sh)); without `WEB_DIR` it serves the Mac app's own page from `web/` instead, which also works in a browser and needs no build.

```sh
bun install && bun run --cwd apps/web build
PUBLIC_URL=https://dynadoro.example.com DATA_DIR=/var/lib/dynadoro WEB_DIR=apps/web/dist node server/server.mjs
```

Put it behind a proxy that does HTTPS (the apps only accept `https`, or `http://localhost` for trying it out).

| Variable | Default | |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:4400` | The address people reach it at |
| `PORT` | `4400` | |
| `DATA_DIR` | `./data` | Back this up |
| `WEB_DIR` | `web/` | The app to serve: `apps/web/dist` once built |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | Without them, live links work and sign-in is off |
| `TRUST_PROXY` | off | Set to `1` behind a proxy, so rate limits see real addresses |
| `PUSH_KEY` | none | Rings phones whose app is closed. Without it that’s off, and the app says so |
| `PUSH_CONTACT` | `PUBLIC_URL` | Where a push service can reach you: an `https:` or `mailto:` address |
| `APP_URL` | `PUBLIC_URL/app/` | Where web sign-in returns, if the app is hosted elsewhere |
| `ACCOUNTS_MAX` | none | No new accounts past this many. Everyone who has one carries on |
| `POLAR_TOKEN`, `POLAR_YEAR`, `POLAR_MONTH` | none | Charge for sync. Without them it's free. See below |
| `POLAR_URL` | `https://api.polar.sh` | `https://sandbox-api.polar.sh` to try it out |
| `TRIAL_DAYS` | `14` | |
| `FREE_ACCOUNTS` | none | Email addresses that don't pay, with commas between |

## Charging for sync

You don't need this to run your own server. How it works: docs/SYNC.md, "Paying for sync".

1. In [Polar](https://polar.sh), make two subscription products, one yearly and one monthly, without a trial (ours needs no card), each price with tax behavior "exclusive": tax is added at the checkout, as the app says. Polar's default takes it out of the price in most countries. The prices shown in the app are in `server/billing.mjs` (`PRICES`), and for the Mac app in `renderSync` in `web/app.js`: keep them the same as Polar's.
2. Make an organization access token with `checkouts:write`, `customers:read`, `customers:write`, `customer_sessions:write` and `subscriptions:read` (to see a renewal that failed).
3. Set `POLAR_TOKEN`, and the products' IDs as `POLAR_YEAR` and `POLAR_MONTH`.
4. Add a webhook to `PUBLIC_URL/api/billing/hook` for `customer.state_changed`, format Raw. Use the address that answers without a redirect.

**The API version is pinned** (`VERSION` in `server/billing.mjs`). Polar makes a new one current every three months and removes the one before the last, so 2026-10 should work until April 2027. Move to the next before then, trying it in the sandbox first. If a version has gone, nobody is treated as unpaid at once: the server goes by what it last knew, and checkouts and deleting an account fail until it's updated.

Do all of it in the sandbox first. It has its own account, products and token.

## On Vercel

The same server runs as a function (`api/index.mjs`), with Redis in place of the data folder.

1. Add the Upstash for Redis integration to the project: `vercel integration add upstash/upstash-kv`.
2. Set `PUBLIC_URL` to the address the site really answers on (no redirect), and `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, for Production.
3. Deploy.

For our site that's `PUBLIC_URL=https://www.dynadoro.app`, since `dynadoro.app` redirects to `www`. Previews keep their data apart from production.

**Google sign-in:** in Google Cloud, make an OAuth client of type "Web application" with the redirect URI `PUBLIC_URL/api/auth/callback`. The only scopes are `openid` and `email`.

## Push: ringing a closed app

When a block ends and the app is closed, the server sends the ring through the browser maker's push service (Google, Apple, Mozilla, Microsoft). It works without an account.

**Running it yourself:** make a key once with `node server/push.mjs` and set it as `PUSH_KEY`. Keep it: with a new key, a phone is only rung again after its app has been opened. Rings waiting are in the data folder, so they survive a restart; one that came due while the server was down is sent if it's less than 5 minutes late.

**On Vercel**, rings wait in [Vercel Queues](https://vercel.com/docs/queues) (public beta), which can hold a message for a set number of seconds. Vercel Schedules can't do this: they start up to 15 minutes late.

1. Set `PUSH_KEY` for Production. Use another one for Preview, or none.
2. Queues is reached with the project's own OIDC token, so there's no other key. If the log says `no Vercel identity token`, turn OIDC on for the project.
3. Deploy. `vercel.json` connects `api/ring.mjs` to the queue. Only the queue can call that function.
4. In the same deploy, say so on our site. In `site/privacy.html`, after "Signing in and sync", add a section called "Ringing when the app is closed", and change the date at the top:

   > If you allow notifications in the web app, it tells our server when your next blocks end, so your phone can ring with the app closed. This works without an account. We can see those times and the address your browser gives us to reach it, and we delete both within a day. The words in the notification are encrypted on your device with a key we never receive. They reach you through your browser maker's push service (Google, Apple, Mozilla or Microsoft). You can turn this off in Settings, This device.

   In `site/index.html`, look again at "Keep Dynadoro on screen while a block runs" and "Without them, what you write in the browser stays there".

**What it costs**, at the prices listed in December 2026 (Queues from $0.60 per million operations, Upstash $0.20 per 100,000 commands):

| | Queue operations | Redis commands |
|---|---|---|
| Start, resume, +5 or another change | 1, and 2 more when the message it replaced arrives | 3, and 1 more then |
| Pause or end | 0, and 2 more as above | 2, and 1 more then |
| A ring | 2, and 2 more if another follows | 1 |

Each rate limit adds a Redis command when its window starts.

Someone with 20 rings and 10 changes a day comes to about a fifth of a cent a month for Queues and half a cent for Redis, plus function time. A phone signed in to an account also checks once per ring whether another device has taken over (1 or 2 Redis commands).

**Limits:** 40 rings up to 20 hours ahead; 300 changes per address and 60 per subscription in 10 minutes. It only ever calls the push services named in `push.mjs`. A subscription that's gone is dropped, and nothing is kept longer than a day.

**In the apps:** Settings → Sync → Server.

**What the server can see:** Google account ids and emails, sizes and times. Pages and settings arrive encrypted. With push: when blocks end and the push address of the browser to ring, for up to a day. The words arrive encrypted with a key only that device has.

**Limits:** with a data folder, run one process (writes are locked in memory). Live links, view-only ones too, expire after 30 days without use.
