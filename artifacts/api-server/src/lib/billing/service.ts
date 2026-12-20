/**
 * Billing state in our database, kept in step with Stripe.
 *
 * - Customers are created by our server before Checkout, so every Stripe
 *   object maps to one user by customer id, whatever order events arrive in.
 * - Webhook effects are computed from objects re-fetched from Stripe (not
 *   from the event payload) and written in one transaction together with the
 *   event id, so a replayed or re-delivered event changes nothing.
 * - An extra calendar is granted per paid invoice of the eligible price, for
 *   that invoice's period only, and spent inside the transaction that saves
 *   the calendar (consumeAllowance), so a failed save spends nothing.
 */
import { and, asc, count, eq, gt, isNull, lte, min, ne, sql } from "drizzle-orm";
import {
  billingCustomersTable,
  billingSubscriptionsTable,
  calendarAllowancesTable,
  db,
  stripeEventsTable,
} from "@workspace/db";
import { logger } from "../logger";
import { EXTRA_CALENDAR_PRICE, priceProblem, type BillingConfig } from "./config";
import {
  allowanceFromInvoice,
  refId,
  subscriptionIsOpen,
  type AllowanceGrant,
  type SubscriptionFacts,
} from "./rules";
import type { StripeGateway } from "./stripeGateway";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Tx | typeof db;

function lockUser(tx: Tx, userId: string) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`billing:${userId}`}))`,
  );
}

// ---------------------------------------------------------------- allowances

/** Unspent extra calendars usable right now, and when the soonest expires. */
export async function availableAllowance(
  executor: Executor,
  userId: string,
  now: Date,
): Promise<{ available: number; expiresAt: Date | null }> {
  const [row] = await executor
    .select({ available: count(), expiresAt: min(calendarAllowancesTable.periodEnd) })
    .from(calendarAllowancesTable)
    .where(usable(userId, now));
  return {
    available: Number(row?.available ?? 0),
    expiresAt: row?.expiresAt ? new Date(row.expiresAt) : null,
  };
}

function usable(userId: string, now: Date) {
  return and(
    eq(calendarAllowancesTable.userId, userId),
    isNull(calendarAllowancesTable.consumedAt),
    isNull(calendarAllowancesTable.revokedAt),
    lte(calendarAllowancesTable.periodStart, now),
    gt(calendarAllowancesTable.periodEnd, now),
  );
}

/**
 * Spend one extra calendar on `calendarId`. Call inside the transaction
 * that inserts the calendar, after the insert: if that transaction rolls
 * back, so does this. The soonest-expiring allowance is spent first.
 * Returns the allowance id, or null if none was available.
 */
export async function consumeAllowance(
  tx: Tx,
  input: { userId: string; calendarId: string; now: Date },
): Promise<string | null> {
  const [candidate] = await tx
    .select({ id: calendarAllowancesTable.id })
    .from(calendarAllowancesTable)
    .where(usable(input.userId, input.now))
    .orderBy(asc(calendarAllowancesTable.periodEnd))
    .limit(1)
    .for("update");
  if (!candidate) return null;
  const [spent] = await tx
    .update(calendarAllowancesTable)
    .set({ consumedAt: input.now, calendarId: input.calendarId })
    .where(
      and(
        eq(calendarAllowancesTable.id, candidate.id),
        isNull(calendarAllowancesTable.consumedAt),
      ),
    )
    .returning({ id: calendarAllowancesTable.id });
  return spent?.id ?? null;
}

// ------------------------------------------------------------ subscriptions

async function upsertSubscription(
  tx: Tx,
  userId: string,
  sub: SubscriptionFacts,
  syncedAt: Date,
) {
  const item = sub.items.data[0];
  const values = {
    stripeSubscriptionId: sub.id,
    userId,
    stripeCustomerId: refId(sub.customer) ?? "",
    status: sub.status,
    priceId: item?.price.id ?? null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
    livemode: sub.livemode,
    stripeCreatedAt: new Date(sub.created * 1000),
    syncedAt,
  };
  await tx
    .insert(billingSubscriptionsTable)
    .values(values)
    .onConflictDoUpdate({
      target: billingSubscriptionsTable.stripeSubscriptionId,
      set: {
        status: values.status,
        priceId: values.priceId,
        cancelAtPeriodEnd: values.cancelAtPeriodEnd,
        currentPeriodEnd: values.currentPeriodEnd,
        syncedAt: values.syncedAt,
      },
      // Never let an older fetch overwrite a newer one.
      setWhere: sql`${billingSubscriptionsTable.syncedAt} <= ${syncedAt.toISOString()}::timestamptz`,
    });
}

async function userForCustomer(
  executor: Executor,
  customerId: string,
): Promise<string | null> {
  const [row] = await executor
    .select({ userId: billingCustomersTable.userId })
    .from(billingCustomersTable)
    .where(eq(billingCustomersTable.stripeCustomerId, customerId));
  return row?.userId ?? null;
}

/** The user's subscription that counts: the oldest open one, else the newest. */
async function currentSubscription(executor: Executor, userId: string) {
  const rows = await executor
    .select()
    .from(billingSubscriptionsTable)
    .where(eq(billingSubscriptionsTable.userId, userId))
    .orderBy(asc(billingSubscriptionsTable.stripeCreatedAt));
  return (
    rows.find((r) => subscriptionIsOpen(r.status)) ?? rows[rows.length - 1] ?? null
  );
}

// ------------------------------------------------------------------ status

export type BillingStatus = {
  priceLabel: string;
  subscription: {
    status: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  } | null;
  extraCalendars: { available: number; expiresAt: string | null };
  canSubscribe: boolean;
  canManage: boolean;
};

export async function billingStatus(
  userId: string,
  now: Date,
): Promise<BillingStatus> {
  const [customer] = await db
    .select()
    .from(billingCustomersTable)
    .where(eq(billingCustomersTable.userId, userId));
  const sub = await currentSubscription(db, userId);
  const allowance = await availableAllowance(db, userId, now);
  return {
    priceLabel: EXTRA_CALENDAR_PRICE.label,
    subscription: sub
      ? {
          status: sub.status,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
        }
      : null,
    extraCalendars: {
      available: allowance.available,
      expiresAt: allowance.expiresAt?.toISOString() ?? null,
    },
    canSubscribe: !sub || !subscriptionIsOpen(sub.status),
    canManage: Boolean(customer),
  };
}

// ---------------------------------------------------------------- checkout

async function ensureCustomer(
  gateway: StripeGateway,
  config: BillingConfig,
  userId: string,
  email: string | null,
) {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [existing] = await tx
      .select()
      .from(billingCustomersTable)
      .where(eq(billingCustomersTable.userId, userId));
    if (existing) return existing;
    // Same key on a retry returns the same Stripe customer (for 24 hours).
    const customer = await gateway.createCustomer(
      { userId, email },
      `app-customer:${userId}`,
    );
    if (customer.livemode !== config.livemode) {
      throw new Error("Stripe customer was created in the wrong mode");
    }
    const [row] = await tx
      .insert(billingCustomersTable)
      .values({ userId, stripeCustomerId: customer.id, livemode: customer.livemode })
      .returning();
    return row;
  });
}

export type CheckoutResult =
  | { kind: "created"; url: string }
  | { kind: "subscription_exists" }
  | { kind: "misconfigured"; problem: string };

/**
 * Start Stripe-hosted Checkout for the extra-calendar plan, unless the user
 * already has an open subscription. Serialized per user; any Checkout
 * Session we opened earlier is expired first, so two tabs can't both pay.
 */
export async function startCheckout(
  gateway: StripeGateway,
  config: BillingConfig,
  user: { id: string; email: string | null },
): Promise<CheckoutResult> {
  const problem = priceProblem(await gateway.retrievePrice(config.priceId), config);
  if (problem) return { kind: "misconfigured", problem };

  const customer = await ensureCustomer(gateway, config, user.id, user.email);

  return db.transaction(async (tx) => {
    await lockUser(tx, user.id);
    const now = new Date();

    // Stripe is the authority on what exists; refresh our copy from it.
    const subs = await gateway.listSubscriptions(customer.stripeCustomerId);
    for (const sub of subs) await upsertSubscription(tx, user.id, sub, now);
    if (subs.some((s) => subscriptionIsOpen(s.status))) {
      return { kind: "subscription_exists" } as const;
    }

    const [fresh] = await tx
      .select()
      .from(billingCustomersTable)
      .where(eq(billingCustomersTable.userId, user.id));
    if (fresh?.openCheckoutSessionId) {
      const previous = await gateway.retrieveCheckoutSession(
        fresh.openCheckoutSessionId,
      );
      if (previous.status === "open") {
        await gateway.expireCheckoutSession(previous.id);
      } else if (previous.status === "complete" && previous.subscription) {
        // Paid moments ago; its webhook may not have arrived yet.
        return { kind: "subscription_exists" } as const;
      }
    }

    const session = await gateway.createCheckoutSession({
      customerId: customer.stripeCustomerId,
      userId: user.id,
      priceId: config.priceId,
      successUrl: `${config.appUrl}/dashboard?billing=success`,
      cancelUrl: `${config.appUrl}/dashboard?billing=canceled`,
    });
    if (!session.url) throw new Error("Stripe returned no Checkout URL");
    await tx
      .update(billingCustomersTable)
      .set({ openCheckoutSessionId: session.id, updatedAt: now })
      .where(eq(billingCustomersTable.userId, user.id));
    return { kind: "created", url: session.url } as const;
  });
}

/** Stripe's customer portal, where people cancel or update their card. */
export async function startPortal(
  gateway: StripeGateway,
  config: BillingConfig,
  userId: string,
): Promise<{ url: string } | null> {
  const [customer] = await db
    .select()
    .from(billingCustomersTable)
    .where(eq(billingCustomersTable.userId, userId));
  if (!customer) return null;
  return gateway.createPortalSession({
    customerId: customer.stripeCustomerId,
    returnUrl: `${config.appUrl}/dashboard`,
  });
}

// ---------------------------------------------------------------- webhooks

export type WebhookEvent = {
  id: string;
  type: string;
  livemode: boolean;
  data: { object: Record<string, any> };
};

type Plan = {
  customerId: string | null;
  subscription?: SubscriptionFacts | null;
  grant?: AllowanceGrant;
  clearCheckoutSessionId?: string;
  note?: string;
};

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

/** Work out an event's effects from fresh Stripe objects (no DB writes). */
async function planEvent(
  event: WebhookEvent,
  gateway: StripeGateway,
  config: BillingConfig,
): Promise<Plan | { ignore: string }> {
  const obj = event.data.object;
  const freshSubscription = async (id: string | null) => {
    if (!id) return null;
    return gateway.retrieveSubscription(id);
  };

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.expired"
  ) {
    return {
      customerId: refId(obj.customer),
      subscription: await freshSubscription(refId(obj.subscription)),
      clearCheckoutSessionId: obj.id,
    };
  }
  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    const fresh = await freshSubscription(obj.id);
    return {
      customerId: refId(obj.customer),
      // Deleted from Stripe entirely: the event's own copy is the last word.
      subscription: fresh ?? (obj as SubscriptionFacts),
    };
  }
  if (event.type === "invoice.paid" || event.type === "invoice.payment_succeeded") {
    const invoice = await gateway.retrieveInvoice(obj.id);
    const decision = allowanceFromInvoice(invoice, config);
    const subscriptionId = refId(
      invoice.parent?.subscription_details?.subscription,
    );
    return {
      customerId: refId(invoice.customer),
      subscription: await freshSubscription(subscriptionId),
      ...(decision.ok ? { grant: decision.grant } : { note: decision.reason }),
    };
  }
  if (event.type === "invoice.payment_failed") {
    return {
      customerId: refId(obj.customer),
      subscription: await freshSubscription(
        refId(obj.parent?.subscription_details?.subscription),
      ),
      note: "payment_failed",
    };
  }
  return { ignore: "event_type_not_handled" };
}

/**
 * Apply one verified Stripe event. Returns what happened, for logs and
 * tests. Throws on a Stripe or database error so the webhook answers 500 and
 * Stripe retries later.
 */
export async function processStripeEvent(
  event: WebhookEvent,
  gateway: StripeGateway,
  config: BillingConfig,
): Promise<string> {
  const [seen] = await db
    .select({ id: stripeEventsTable.eventId })
    .from(stripeEventsTable)
    .where(eq(stripeEventsTable.eventId, event.id));
  if (seen) return "duplicate";

  let outcome: string;
  let plan: Plan | null = null;
  if (event.livemode !== config.livemode) {
    outcome = "ignored: mode_mismatch";
  } else {
    const planned = await planEvent(event, gateway, config);
    if ("ignore" in planned) {
      outcome = `ignored: ${planned.ignore}`;
    } else {
      plan = planned;
      outcome = "applied";
    }
  }
  const syncedAt = new Date();

  return db.transaction(async (tx) => {
    const userId = plan?.customerId
      ? await userForCustomer(tx, plan.customerId)
      : null;
    if (plan && !userId) {
      // Not a customer this app created (e.g. made by hand in the Dashboard).
      outcome = "ignored: unknown_customer";
      plan = null;
    }
    if (userId) await lockUser(tx, userId);

    // Recording the event first makes a concurrent duplicate wait, then no-op.
    const [recorded] = await tx
      .insert(stripeEventsTable)
      .values({ eventId: event.id, type: event.type, outcome })
      .onConflictDoNothing()
      .returning({ id: stripeEventsTable.eventId });
    if (!recorded) return "duplicate";
    if (!plan || !userId) return outcome;

    if (plan.subscription && refId(plan.subscription.customer) === plan.customerId) {
      await upsertSubscription(tx, userId, plan.subscription, syncedAt);
    }
    if (plan.clearCheckoutSessionId) {
      await tx
        .update(billingCustomersTable)
        .set({ openCheckoutSessionId: null, updatedAt: syncedAt })
        .where(
          and(
            eq(billingCustomersTable.userId, userId),
            eq(billingCustomersTable.openCheckoutSessionId, plan.clearCheckoutSessionId),
          ),
        );
    }
    if (plan.grant) {
      const grantOutcome = await grantAllowance(tx, userId, plan.grant);
      outcome = grantOutcome;
      await tx
        .update(stripeEventsTable)
        .set({ outcome })
        .where(eq(stripeEventsTable.eventId, event.id));
    } else if (plan.note) {
      outcome = `applied: ${plan.note}`;
      await tx
        .update(stripeEventsTable)
        .set({ outcome })
        .where(eq(stripeEventsTable.eventId, event.id));
    }
    return outcome;
  });
}

async function grantAllowance(
  tx: Tx,
  userId: string,
  grant: AllowanceGrant,
): Promise<string> {
  // Only the user's oldest open subscription earns calendars, so a
  // duplicate subscription (which checkout prevents) never doubles them.
  const older = await tx
    .select({ id: billingSubscriptionsTable.stripeSubscriptionId, status: billingSubscriptionsTable.status })
    .from(billingSubscriptionsTable)
    .where(
      and(
        eq(billingSubscriptionsTable.userId, userId),
        ne(billingSubscriptionsTable.stripeSubscriptionId, grant.subscriptionId),
        sql`${billingSubscriptionsTable.stripeCreatedAt} < (
          select coalesce(min(${billingSubscriptionsTable.stripeCreatedAt}), 'infinity'::timestamptz)
          from ${billingSubscriptionsTable}
          where ${billingSubscriptionsTable.stripeSubscriptionId} = ${grant.subscriptionId}
        )`,
      ),
    );
  const kept = older.find((s) => subscriptionIsOpen(s.status));
  if (kept) {
    logger.error(
      { userId, subscriptionId: grant.subscriptionId, keptSubscriptionId: kept.id },
      "duplicate subscription paid; no extra calendar granted (refund it in Stripe)",
    );
    return "ignored: duplicate_subscription";
  }

  const [inserted] = await tx
    .insert(calendarAllowancesTable)
    .values({
      userId,
      stripeInvoiceId: grant.invoiceId,
      stripeSubscriptionId: grant.subscriptionId,
      periodStart: grant.periodStart,
      periodEnd: grant.periodEnd,
    })
    .onConflictDoNothing()
    .returning({ id: calendarAllowancesTable.id });
  return inserted ? "applied: granted" : "applied: already_granted";
}
