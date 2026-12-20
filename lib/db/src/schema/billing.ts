import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Stripe billing for the "$1/month, one extra calendar per paid month" plan.
 * See docs/billing-stripe.md. Everything here is written only by the billing
 * routes and the verified Stripe webhook; nothing is read while billing is off.
 */

/**
 * One Stripe customer per app user, created by our server (never from the
 * browser) before Checkout starts, so every later Stripe event can be mapped
 * back to exactly one user by its customer id, in any order.
 */
export const billingCustomersTable = pgTable("billing_customers", {
  userId: text("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  stripeCustomerId: text("stripe_customer_id").notNull().unique(),
  /** Stripe mode the customer was made in; test-mode only for now. */
  livemode: boolean("livemode").notNull(),
  /** The Checkout Session still open for this user, if any (expired before a new one). */
  openCheckoutSessionId: text("open_checkout_session_id"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Our copy of each Stripe subscription, always written from a fresh fetch of
 * the subscription (never from an event payload), so late or out-of-order
 * events can't roll it back: a row only moves forward in `syncedAt`.
 */
export const billingSubscriptionsTable = pgTable(
  "billing_subscriptions",
  {
    stripeSubscriptionId: text("stripe_subscription_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    /** Stripe's status: active, past_due, canceled, incomplete, ... */
    status: text("status").notNull(),
    priceId: text("price_id"),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    livemode: boolean("livemode").notNull(),
    /** Stripe's `created`; the oldest live subscription is the one that counts. */
    stripeCreatedAt: timestamp("stripe_created_at", {
      withTimezone: true,
    }).notNull(),
    /** When we fetched this state from Stripe. */
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("billing_subscriptions_user_idx").on(table.userId)],
);

/**
 * Stripe events already handled, so a replayed or re-delivered event is a
 * no-op. Written in the same transaction as the event's effects.
 */
export const stripeEventsTable = pgTable("stripe_events", {
  eventId: text("event_id").primaryKey(),
  type: text("type").notNull(),
  /** "applied" or "ignored: <reason>". */
  outcome: text("outcome").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * One extra calendar, granted for one successfully paid billing period of
 * the eligible price. Usable only inside [periodStart, periodEnd); it does
 * not roll over. Spent in the same transaction that saves the calendar.
 * `calendarId` has no foreign key, like generation_events, so deleting the
 * calendar never refunds the allowance.
 */
export const calendarAllowancesTable = pgTable(
  "calendar_allowances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    stripeInvoiceId: text("stripe_invoice_id").notNull().unique(),
    stripeSubscriptionId: text("stripe_subscription_id").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    calendarId: uuid("calendar_id"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    // Two invoices for the same subscription period never grant twice.
    uniqueIndex("calendar_allowances_subscription_period_idx").on(
      table.stripeSubscriptionId,
      table.periodStart,
    ),
    index("calendar_allowances_user_idx").on(table.userId, table.periodEnd),
    check(
      "calendar_allowances_period_valid",
      sql`${table.periodEnd} > ${table.periodStart}`,
    ),
    check(
      "calendar_allowances_consumed_has_calendar",
      sql`(${table.consumedAt} is null) = (${table.calendarId} is null)`,
    ),
  ],
);

export type BillingCustomer = typeof billingCustomersTable.$inferSelect;
export type BillingSubscription = typeof billingSubscriptionsTable.$inferSelect;
export type CalendarAllowance = typeof calendarAllowancesTable.$inferSelect;
