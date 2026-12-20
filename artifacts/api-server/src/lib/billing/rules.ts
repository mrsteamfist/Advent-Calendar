/**
 * Pure billing rules: which paid invoice grants an extra calendar, which
 * subscription states block a second checkout, and which quota a new
 * calendar spends. No I/O, so they are unit-tested directly.
 */
import { EXTRA_CALENDAR_PRICE, type BillingConfig } from "./config";

type Ref = string | { id: string } | null | undefined;

export function refId(ref: Ref): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

/** The fields of a Stripe Invoice (API 2025-03-31 and later) we rely on. */
export type InvoiceFacts = {
  id: string;
  status: string | null;
  livemode: boolean;
  customer: Ref;
  billing_reason: string | null;
  amount_paid: number;
  currency: string;
  parent?: {
    subscription_details?: { subscription: Ref } | null;
  } | null;
  lines: {
    data: Array<{
      amount: number;
      period: { start: number; end: number };
      pricing?: { price_details?: { price: Ref } | null } | null;
      parent?: {
        subscription_item_details?: {
          subscription: Ref;
          proration: boolean;
        } | null;
      } | null;
    }>;
  };
};

/** The fields of a Stripe Subscription we keep. */
export type SubscriptionFacts = {
  id: string;
  customer: Ref;
  status: string;
  cancel_at_period_end: boolean;
  livemode: boolean;
  created: number;
  items: {
    data: Array<{ price: { id: string }; current_period_end: number }>;
  };
};

export type AllowanceGrant = {
  invoiceId: string;
  customerId: string;
  subscriptionId: string;
  periodStart: Date;
  periodEnd: Date;
};

/** Invoices for a new subscription or a monthly renewal; never prorations or manual ones. */
const GRANTING_BILLING_REASONS = new Set([
  "subscription_create",
  "subscription_cycle",
]);

/**
 * Whether a (freshly fetched) invoice pays for one billing period of the
 * eligible price, and for which period. Anything else grants nothing.
 */
export function allowanceFromInvoice(
  invoice: InvoiceFacts,
  config: Pick<BillingConfig, "priceId" | "livemode">,
): { ok: true; grant: AllowanceGrant } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (invoice.status !== "paid") return no("invoice_not_paid");
  if (invoice.livemode !== config.livemode) return no("mode_mismatch");
  if (!GRANTING_BILLING_REASONS.has(invoice.billing_reason ?? "")) {
    return no("billing_reason_not_eligible");
  }
  const customerId = refId(invoice.customer);
  if (!customerId) return no("no_customer");
  const subscriptionId = refId(invoice.parent?.subscription_details?.subscription);
  if (!subscriptionId) return no("not_a_subscription_invoice");
  if (invoice.currency !== EXTRA_CALENDAR_PRICE.currency) return no("currency");
  // A 100% coupon or credit leaves nothing paid: no grant.
  if (invoice.amount_paid < EXTRA_CALENDAR_PRICE.unitAmount) {
    return no("amount_not_paid");
  }

  const line = invoice.lines.data.find(
    (l) =>
      refId(l.pricing?.price_details?.price) === config.priceId &&
      !l.parent?.subscription_item_details?.proration &&
      l.amount >= EXTRA_CALENDAR_PRICE.unitAmount,
  );
  if (!line) return no("no_eligible_price_line");
  const lineSubscription = refId(
    line.parent?.subscription_item_details?.subscription,
  );
  if (lineSubscription && lineSubscription !== subscriptionId) {
    return no("line_subscription_mismatch");
  }
  if (!(line.period.end > line.period.start)) return no("period_invalid");

  return {
    ok: true,
    grant: {
      invoiceId: invoice.id,
      customerId,
      subscriptionId,
      periodStart: new Date(line.period.start * 1000),
      periodEnd: new Date(line.period.end * 1000),
    },
  };
}

/**
 * Subscription states that already cover the user (or may still become
 * paid), so a second checkout would create a duplicate subscription.
 */
const OPEN_STATUSES = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "incomplete",
  "paused",
]);

export function subscriptionIsOpen(status: string): boolean {
  return OPEN_STATUSES.has(status);
}

export type CalendarQuota =
  | { ok: true; source: "free" }
  | { ok: true; source: "allowance" }
  | { ok: false };

/**
 * Which quota a new calendar spends: the free calendar first, and an extra
 * (paid-month) calendar only when the free one is not available.
 */
export function chooseCalendarQuota(input: {
  freeAvailable: boolean;
  allowanceAvailable: boolean;
}): CalendarQuota {
  if (input.freeAvailable) return { ok: true, source: "free" };
  if (input.allowanceAvailable) return { ok: true, source: "allowance" };
  return { ok: false };
}
