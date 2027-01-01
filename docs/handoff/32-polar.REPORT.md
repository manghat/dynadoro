# 32 · Polar: report

Paid sync works against Polar's real sandbox: both prices, renewal, a declined renewal, cancelling and deleting the account. Three faults turned up that the pretend Polar had hidden; they're fixed. Committed on `ux/paid-sync`; not pushed, merged, deployed or installed. Nothing was created in the live account.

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
| Fields read | All there and as expected: `active_subscriptions`, `product_id`, `current_period_end`, `cancel_at_period_end`, `external_id`, `customer_portal_url` |

Also passing: 19 billing tests, 78 sync tests, 107 in `packages/sync`, type checks.

## Not tested
- The buttons in the web app and the Mac app against the real Polar. blood-browser refused localhost in this session, so a script stood in for the app. The checkout and portal pages were used in blood-browser.
- Coming back after a declined renewal by adding a good card (covered by the pretend Polar only), and Polar giving up after three weeks.
- A webhook from Polar straight to a public address. The CLI forwarded them, and it sent every kind, not only `customer.state_changed`.
- A buyer in the US, Canada or India, where tax is added. All purchases were from Germany.

## Decided by the owner
**Tax goes on top of the price, everywhere** (1 Jan 2027), which is what the app says: "plus any tax". Polar's default does that only in the US, Canada and India, so each price is set to `tax_behavior: exclusive`. Checked in the sandbox with checkouts that weren't paid: $24 comes to $28.56 in Germany, $28.80 in the UK, $28.32 in India and $26.13 in New York. The purchases above were made before this, with tax inside the price.

## Left for the owner, in the live account
Done by Wed 6 Jan; cutoff Fri 8 Jan.

1. **Finance → Account:** identity (document and selfie), a payout account (the bank account must be in the same country as the business or home, in its currency), a product description, the website, and a support email confirmed by code.
2. **Two products,** as in the sandbox: $24 yearly and $3 monthly, no trial, tax behavior exclusive. Needed before the review.
3. **An access token** with the five scopes. Also needed before the review. Give it no expiry, or note the date: when it runs out, nobody can pay or delete an account.
4. **A webhook** to `https://www.dynadoro.app/api/billing/hook`, format Raw, version 2026-10, only `customer.state_changed`.
5. **Submit for review.** Polar says the first answer is automatic, in minutes. If it's a no and the appeal is too, a person replies in one to two business days, so submit early.
6. **Vercel, Production:** `POLAR_TOKEN`, `POLAR_YEAR`, `POLAR_MONTH`. Leave `POLAR_URL` unset. They take effect at the next deploy, and sync charges from then on.
7. After that deploy, buy once with a real card, then refund it in Polar.

A session can do 2 and 4 with the CLI if asked; it needs `polar auth login --production` first.
