# Extra calendars with Stripe ($1 USD/month)

Status: **built, OFF by default, test mode only.** Nothing here charges
anyone, and the published app never runs it (see "Gates").

## What it does

- A user may subscribe for **$1.00 USD per month** (Stripe Billing,
  Stripe-hosted Checkout).
- Each **successfully paid** billing period of that price grants **one extra
  calendar** (12 or 24 days), usable only inside that period. It does **not
  roll over**: an unused one expires when the period ends.
- This is **in addition to** the free allowance (one calendar per rolling 25
  days, built on the separate free-limit branch). The **free calendar is
  spent first**; an extra one is spent only when the free one isn't available.
- An extra calendar is spent **only when a calendar is actually kept**: the
  debit runs in the same database transaction that counts the calendar
  (approving its Day 1, as the free limit does), so a failed or
  abandoned one spends nothing. Deleting a kept calendar does not refund it.
- Cancelling (in Stripe's customer portal) stops future charges. **Existing
  calendars are never touched**, and a period already paid for keeps its
  extra calendar until that period ends.
- One subscription per user: checkout is refused while one is open
  (`active`, `trialing`, `past_due`, `unpaid`, `incomplete`, `paused`).

## How it is built

| Piece | File |
| --- | --- |
| Gate and price check | `artifacts/api-server/src/lib/billing/config.ts` |
| Pure rules (which invoice grants what, quota order) | `artifacts/api-server/src/lib/billing/rules.ts` |
| Stripe calls (official `stripe` SDK, mockable) | `artifacts/api-server/src/lib/billing/stripeGateway.ts` |
| DB state, checkout, portal, webhook processing, allowance spend | `artifacts/api-server/src/lib/billing/service.ts` |
| Routes | `artifacts/api-server/src/routes/billing.ts`, webhook mounted in `src/app.ts` |
| Tables | `lib/db/src/schema/billing.ts` |
| Dashboard card | `artifacts/advent-calendar-prototype/src/lib/billing.ts`, `src/components/billing-section.tsx` |

Routes (all **404 unless billing is on**):

- `GET /api/billing/status`: plan state and extra calendars ready to use.
- `POST /api/billing/checkout`: returns a Stripe Checkout URL. Server-side
  it checks the configured price is exactly $1.00 USD, monthly, licensed,
  active and test-mode; creates or reuses this user's Stripe customer
  (`metadata.app_user_id` = the Clerk user id); re-reads the customer's
  subscriptions from Stripe and refuses (409) if one is open; expires any
  Checkout Session it opened earlier; all under a per-user lock.
- `POST /api/billing/portal`: returns a Stripe customer portal URL.
- `POST /api/billing/webhook`: Stripe events, raw body, signature verified
  with the SDK (`Stripe.webhooks.constructEvent`).

Webhook processing:

- **Replay-safe**: each event id is recorded in `stripe_events` in the same
  transaction as its effects; a repeat is a no-op. Grants are unique per
  invoice and per (subscription, period start).
- **Order-independent**: effects come from objects **re-fetched from
  Stripe**, never from the event payload, and subscription rows only move
  forward in time. The Stripe customer is created by our server before
  Checkout, so `invoice.paid` can be mapped to the user even if it arrives
  before `checkout.session.completed`.
- **Grants only** for an invoice that is `paid`, test-mode, billing reason
  `subscription_create` or `subscription_cycle`, USD, with at least $1.00
  actually paid, and a non-proration line for the configured price; for that
  line's period. Failed payments, open invoices, 100%-off coupons, prorations
  and other prices grant nothing.
- Events for customers this app didn't create, and live-mode events, are
  recorded and ignored. A second open subscription for the same user (which
  checkout prevents) never earns calendars; it is logged for a refund.
- Errors answer 500, so Stripe retries.

Handled events: `checkout.session.completed`, `checkout.session.expired`,
`customer.subscription.created|updated|deleted|paused|resumed`,
`invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`.

Tables (additive; created by `pnpm --filter @workspace/db run push`, which
the API `dev` script already runs): `billing_customers`,
`billing_subscriptions`, `stripe_events`, `calendar_allowances`.

## Gates (all default off)

Server, `billing/config.ts`. Billing is on only if **all** hold:

| Env | Required value |
| --- | --- |
| `BILLING_ENABLED` | exactly `on` |
| `REPLIT_DEPLOYMENT` | not `1` (never on in the published app) |
| `STRIPE_SECRET_KEY` | `sk_test_…` or `rk_test_…`; **live keys are refused** |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` |
| `STRIPE_EXTRA_CALENDAR_PRICE_ID` | `price_…` of a $1.00 USD monthly price |
| `BILLING_APP_URL` | `https://…` (or `http://localhost…`) where Stripe returns people |

Website: the card renders only if the build has `VITE_BILLING_UI=on` **and**
`/api/billing/status` answers (it is 404 when the server gate is off).

## Replit and Stripe sandbox setup (development only)

Replit documents two Stripe setups
(<https://docs.replit.com/features/monetization/stripe-payments>). The
**Replit Stripe connector** is provisioned and wired by Replit Agent, with no
documented code-level API, so it doesn't fit code written outside Agent.
This feature uses Replit's other documented path, **your own Stripe keys in
Secrets**, with the secret names Replit documents (`STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`). Replit says to use one method per environment: do
not also add the Stripe connector to this App.

1. **Stripe sandbox.** In the Stripe Dashboard, create or open a sandbox
   (test mode). Never use the live account for this.
2. **Product and price.** Products → Add product "Extra calendar". Price:
   **Recurring, $1.00 USD, Monthly**, standard pricing (not metered). Copy the
   `price_…` id.
3. **Customer portal.** Settings → Billing → Customer portal (in the
   sandbox): allow **cancel subscriptions** (at end of billing period
   recommended) and **update payment methods**; do **not** allow switching
   plans or changing quantity. Save. (The portal must be saved once in test
   mode before `POST /billing/portal` works.)
4. **Checkout settings (recommended).** If your Dashboard offers "Limit
   customers to one subscription" for Checkout, turn it on as a second guard.
5. **API key.** Developers → API keys → the sandbox **secret key**
   (`sk_test_…`). A restricted key (`rk_test_…`) also works with write access
   to Customers, Checkout Sessions and Customer portal, and read access to
   Prices, Subscriptions and Invoices.
6. **Webhook.** Either
   - Stripe CLI (Replit's documented dev flow), from the Replit shell:
     `stripe listen --forward-to localhost:<API port>/api/billing/webhook`
     and copy the printed `whsec_…`; or
   - Developers → Webhooks → Add endpoint
     `https://<your Replit dev domain>/api/billing/webhook` with the events
     listed above, then copy its signing secret.
7. **Replit Secrets (workspace / Development only).**
   `BILLING_ENABLED=on`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `STRIPE_EXTRA_CALENDAR_PRICE_ID`, `BILLING_APP_URL=https://<dev domain>`,
   `VITE_BILLING_UI=on`. **Do not put any of these in Production app
   secrets** (Replit's publish check expects a live key under
   `STRIPE_SECRET_KEY` there, and our gate refuses deployments anyway).
8. Restart the API workflow (it runs `db push` first), sign in, open the
   dashboard: the "Extra calendars" card appears.

## Test-mode checklist (sandbox)

Use Stripe test cards only. All of this is in Stripe's sandbox; nothing is
charged.

1. Subscribe with `4242 4242 4242 4242` → card shows active and
   "Extra calendars ready to use: 1".
2. Subscribe again (second tab) → refused with "You already have the
   extra-calendar plan".
3. Stripe Dashboard → the event → **Resend** `invoice.paid` → still 1.
4. Manage billing → cancel → card shows cancellation date; calendars stay.
5. Failed renewal: subscribe a new test user with `4000 0000 0000 0341`
   (attaches, then charges fail) on a **test clock**; advance one month →
   `past_due`, no new extra calendar. Update the card in the portal → paid
   → one extra calendar for that month.
6. Renewal without rollover: on a test clock, advance a month without using
   the extra calendar → still 1 ready (the new month's), not 2.
7. With the free calendar used and an extra one ready: create a calendar and
   approve its Day 1 → the extra one is spent and the "next free calendar"
   date is unchanged; start over on a preview before approving → nothing is
   spent.

## Verified so far

- **Mock Stripe only** (no Stripe network calls): 26 end-to-end API tests
  in `src/billing.e2e.test.ts` (real app, routes and SQL on in-memory
  PGlite; webhook signatures made and checked with the real SDK), 5 of them
  driving the real create / preview / keep flow with the free limit, and 9
  unit tests in `src/lib/billing/billing.test.ts`; 6 render/copy tests for
  the card in `advent-calendar-prototype/src/lib/billing.test.ts`.
- **Not verified**: a run against a real Stripe sandbox (none was
  configured); true parallel sessions on a real Postgres (PGlite has one
  session, so the concurrency tests are serialized; the protection relies
  on Postgres advisory and row locks); the card's look in a browser.

## How it fits the free limit

The free limit is one calendar per month (`src/lib/allowance.ts`,
`freeMonth.ts`): reserved when the owner **approves Day 1**
(`POST /api/previews/:id/approve`), unlocking again one calendar month after
that approval. The paid extra calendar plugs into the same approval, under
the account's advisory lock and only while billing is on:

- Approving Day 1: if the free calendar is available it is reserved.
  Otherwise one paid extra calendar is spent (`consumeAllowance`, its
  `calendar_id` set) in the same transaction; if neither is available the
  answer is 403 (`generation_interval` or `free_calendar_pending`). Repeating
  an approval, or finishing a failed calendar, spends nothing.
- A paid calendar writes no free usage row, so it never moves the date of the
  next free calendar, and it can be used while the free one is still being
  written.
- Starting or redoing a Day 1 preview is allowed when a paid extra calendar
  is ready; nothing is spent until approval, so a discarded or abandoned
  preview costs nothing.
- `GET /api/me`: `canCreateCalendar` is true when either is available;
  `nextEligibleGenerationAt` still shows the next free date.
- With billing off (the default, and always in a published deployment) none
  of the billing tables are read and the free limit is unchanged.

## Release gates (before any real money)

1. Combined free-limit + billing run on Replit with billing on in
   Development.
2. Full test-mode checklist passed in a Stripe sandbox on Replit.
3. Owner decisions: refunds and disputes (currently an unused extra calendar
   is not revoked on refund), taxes / Stripe Tax, receipts, terms of
   service and privacy policy text for payments, support contact.
4. A separate change to allow live mode (today live keys and deployments are
   refused in code), with live product/price created by the owner, a live
   webhook endpoint and secret in Production app secrets, and owner sign-off.
5. Stripe account activation (business verification) by the owner.
