# Run your own Dynadoro server

One Node process (20 or later), no dependencies, data in a folder. It serves the web app at `/app/` and the sync API.

```sh
PUBLIC_URL=https://dynadoro.example.com DATA_DIR=/var/lib/dynadoro node server/server.mjs
```

Put it behind a proxy that does HTTPS (the apps only accept `https`, or `http://localhost` for trying it out).

| Variable | Default | |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:4400` | The address people reach it at |
| `PORT` | `4400` | |
| `DATA_DIR` | `./data` | Back this up |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | Without them, live links work and sign-in is off |
| `TRUST_PROXY` | off | Set to `1` behind a proxy, so rate limits see real addresses |
| `APP_URL` | `PUBLIC_URL/app/` | Where web sign-in returns, if the app is hosted elsewhere |

## On Vercel

The same server runs as a function (`api/index.mjs`), with Redis in place of the data folder.

1. Add the Upstash for Redis integration to the project: `vercel integration add upstash/upstash-kv`.
2. Set `PUBLIC_URL` to the address the site really answers on (no redirect), and `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, for Production.
3. Deploy.

For our site that's `PUBLIC_URL=https://www.dynadoro.app`, since `dynadoro.app` redirects to `www`. Previews keep their data apart from production.

**Google sign-in:** in Google Cloud, make an OAuth client of type "Web application" with the redirect URI `PUBLIC_URL/api/auth/callback`. The only scopes are `openid` and `email`.

**In the apps:** Settings → Sync → Server.

**What the server can see:** Google account ids and emails, sizes and times. Pages and settings arrive encrypted.

**Limits:** with a data folder, run one process (writes are locked in memory). Live links expire after 30 days without use.
