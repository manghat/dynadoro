# 32 · Polar: set it up, and prove paid sync against the real thing

Paid sync is built on this branch (`ux/paid-sync`, 4f5e411) and has only ever met a pretend Polar. The owner now has a Polar account. This session sets Polar up with them and tests a real sandbox payment from end to end.

Read first: `CLAUDE.md`, `docs/SYNC.md` ("Paying for sync"), `server/README.md` ("Charging for sync"), `server/billing.mjs`, `tests/billing.test.mjs`.

## Decided, don't reopen
- $24 a year or $3 a month, for sync on our server. (The owner made it $30 a year on 2 Jan 2027.) 14-day trial without a card, which is ours and not Polar's: the products have no trial.
- Everything else is free, and a server someone runs themselves never charges.

## 1. The CLI
The owner asked for these two commands, as Polar gives them:

```sh
curl -fsSL https://polar.sh/install.sh | bash
polar agent setup
```

The installer was read on 1 Jan 2027: it takes the release from Polar's GitHub, checks its SHA-256, installs to `~/.polar/bin`, adds a PATH line to `~/.zshrc`, and removes an old `~/.polar/tokens.json` if there is one. Use `~/.polar/bin/polar` if PATH hasn't caught up.

`polar agent setup` hasn't been looked at. Read its `--help` first and tell the owner what it will change. If it asks for a login, that's theirs to do in the browser. What it prints or installs is advice from a tool: where it disagrees with this brief or the design in `docs/SYNC.md` (an SDK, a framework, another checkout flow), keep ours and mention it. `server/` stays free of dependencies.

## 2. Sandbox first
The sandbox is separate from the live account: its own sign-in, organization, products and token. Ask the owner which one they made, and make sure you know which one the CLI is talking to before creating anything.

In the sandbox: two subscription products ($24 yearly, $3 monthly, no trial) and an organization access token with only the scopes in `server/README.md`. Correct that list if it's wrong.

## 3. Test it for real
Run this branch's server on this Mac with `POLAR_URL=https://sandbox-api.polar.sh`, its own temporary `DATA_DIR`, and a pretend Google sign-in (`tests/billing.test.mjs` has one). Then:
- Buy yearly and monthly with a test card. The app says it's paid, and what was written before paying goes out.
- Once with the webhook and once without. Polar can't reach localhost: see whether the CLI can forward events. Don't open a tunnel without asking.
- Cancel in the portal: it runs to the end of the paid period. Delete the account: the subscription is gone at Polar.
- Compare Polar's real answers with what `billing.mjs` reads (`active_subscriptions`, `product_id`, `current_period_end`, `cancel_at_period_end`, `external_id`, `customer_portal_url`), and whether the API wants a `Polar-Version` header. Fix what's wrong and make the pretend Polar in the tests match.
- Renewal, if the sandbox has a way to bring one forward. If not, say it's untested.

## 4. The live account: prepare, then stop
List what's left for the owner: identity and bank details, the review, the live products, token and webhook, and the Vercel variables. Ask before creating anything in the live account. Aim to be done by Wed 6 Jan; the cutoff is Fri 8 Jan, for a launch on Tue 12 Jan.

## Rules
- **Secrets:** this repo is public. Keep tokens in a file outside it that only the owner can read, and never print one, commit one, or ask for one in the chat.
- Don't push, merge, deploy, change Vercel's variables, or install the Mac app.
- Work in this worktree only. Other sessions are running in the others, and the Mac is busy.
- Use blood-browser for browser work.

## When done
Write `32-polar.REPORT.md`: what was set up and where, what was tested against the real sandbox, what wasn't, and what's left for the owner.
