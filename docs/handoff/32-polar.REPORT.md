# 32 · Polar: report

Paid sync works against Polar's real sandbox: both prices, renewal, a declined renewal, cancelling and deleting the account. Three faults turned up that the pretend Polar had hidden; they're fixed. Committed on `ux/paid-sync`; not pushed, merged, deployed or installed. The live account is approved and set up; nothing is deployed, so nobody can buy yet.

## Set up
- **Polar CLI 3.8.1** in `~/.polar/bin`, signed in to the sandbox only. `polar agent setup` wasn't run: it would add Polar's plugin (skills and an MCP server) to Claude Code for every project, and nothing here needed it.
- **Sandbox organization** "Dynadoro" with two products, no trial: yearly $24 `05063efd-6139-4c7b-9c1e-75f59f1fee91`, monthly $3 `01825589-1f83-4417-b399-d4d68bcb5000`.
- **Sandbox token** in `~/.config/dynadoro-polar/sandbox-token`, outside the repo, readable by the owner only. Scopes: the four in `server/README.md` and `subscriptions:read`, now listed there.

## Fixed
1. **A declined renewal stopped sync at once, and could sell a second subscription.** Polar takes a past-due subscription off the customer's state, and retries the card for three weeks. The server now looks for past-due ones too, counts the three days from the failure, and the app says what happened and points to Manage.
2. **A retired API version read as "never paid".** Polar answers one with a 404, as it does for an unknown customer. The server now sends `Polar-Version: 2026-10` and tells the two apart. **Move to the next version before April 2027.**
3. **A lost webhook could give a free period.** Polar moves the subscription on, then charges 15 minutes later. An answer from in between says it's paid. The server now asks again once a day about accounts that pay.

The pretend Polar in `tests/billing.test.mjs` now behaves like the real one in these three ways, with three new tests.

## Tested against the sandbox
This branch's server on localhost, a pretend Google, and the app's own sync client run from a script.

| | |
|---|---|
| Yearly, with the webhook | The server knew before the app asked. What was written after the trial ended reached a second device |
| Monthly, without any webhook | Found when the app next looked; the same |
| Buying twice | Refused |
| Renewal, brought forward with `polar subscriptions update --current-billing-period-end` | Charged $24 again 15 minutes after the date; the app shows the new date |
| Declined renewal (card 4000 0000 0000 0341) | Past due; three days' grace; no second sale |
| Cancelling in the portal | "Ends on 1 January 2028" |
| Deleting the account | Subscription cancelled and customer gone at Polar at once |
| The buttons, in blood-browser (2 Jan) | Web app: trial, $24 a year, paid $28.56 with German tax on top, back in the app as paid, Manage opens the portal. The Mac app's interface: the same with $3 a month, $3.57 |
| Fields read | All there and as expected: `active_subscriptions`, `product_id`, `current_period_end`, `cancel_at_period_end`, `external_id`, `customer_portal_url` |

Also passing: 19 billing tests, 78 sync tests, 107 in `packages/sync`, type checks.

## Not tested
- The installed Mac app opening the checkout in the default browser. Its interface was tested in a browser, where the same buttons go to the same pages.
- Coming back after a declined renewal by adding a good card (covered by the pretend Polar only), and Polar giving up after three weeks.
- A webhook from Polar straight to a public address. The CLI forwarded them, and it sent every kind, not only `customer.state_changed`.
- A paid purchase from outside Germany. Totals for the UK, India and New York were checked without paying.

## Decided by the owner
**Tax goes on top of the price, everywhere** (1 Jan 2027), which is what the app says: "plus any tax". Polar's default does that only in the US, Canada and India, so each price is set to `tax_behavior: exclusive`. Checked in the sandbox with checkouts that weren't paid: $24 comes to $28.56 in Germany, $28.80 in the UK, $28.32 in India and $26.13 in New York. The purchases above were made before this, with tax inside the price.

## The live account
- **Approved by Polar** on 1 Jan 2027 (status `active`).
- **Products:** yearly $24 `cd37d48e-ba73-42dd-84b6-1e040abcfff5`, monthly $3 `df3a2c34-26f6-45ce-94b0-872c80be532d`. Tax on top, no trial.
- **Token** in `~/.config/dynadoro-polar/live-token`, outside the repo, readable by the owner only, with the same five scopes. Made again on 1 Jan, as the first one ran out after 90 days. A token can't be extended: to replace one, make a new one, deploy it, then delete the old.
- **Webhook** to `https://www.dynadoro.app/api/billing/hook`: `customer.state_changed`, Raw, 2026-10.

## Left
Cutoff Fri 8 Jan, launch Tue 12 Jan. Each needs the owner's go-ahead.

1. **Vercel, Production:** `POLAR_TOKEN`, `POLAR_YEAR`, `POLAR_MONTH` (the live IDs above). Leave `POLAR_URL` unset. They take effect at the next deploy.
2. **Merge into `main` and deploy.** Sync charges from then on, after each account's 14 days.
3. **One real purchase,** refunded in Polar.
4. **`FREE_ACCOUNTS`,** if the owner's own account is to sync for free. After the purchase, as a free account can't buy.
5. **A Mac release** with the plan in Settings. Copies up to 2.12 only say that sync has stopped.
6. **Delete the first live token** in Polar, Settings, Access Tokens (the one with an expiry date).
7. **Before April 2027:** move to Polar's next API version (`server/README.md`).
