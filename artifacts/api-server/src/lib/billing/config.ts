/**
 * Billing gate: the "$1/month, one extra calendar per paid month" plan is OFF
 * unless every check below passes. When it is off, every /api/billing route
 * (including the webhook) answers 404 and nothing calls Stripe.
 *
 * Test mode only. A live key is refused, and so is a published Replit
 * deployment (REPLIT_DEPLOYMENT=1), until a later change and owner sign-off
 * add live mode. See docs/billing-stripe.md "Release gates".
 *
 * Env (names follow Replit's "your own Stripe keys" setup):
 *   BILLING_ENABLED=on                    the switch; anything else is off
 *   STRIPE_SECRET_KEY=sk_test_… | rk_test_…
 *   STRIPE_WEBHOOK_SECRET=whsec_…
 *   STRIPE_EXTRA_CALENDAR_PRICE_ID=price_… a $1.00 USD monthly recurring price
 *   BILLING_APP_URL=https://…              where Stripe sends people back
 */

export type BillingConfig = {
  secretKey: string;
  webhookSecret: string;
  priceId: string;
  /** Origin + base path, without a trailing slash. */
  appUrl: string;
  /** Always false for now: test mode only. */
  livemode: false;
};

export type BillingGate =
  | { enabled: true; config: BillingConfig }
  | { enabled: false; reason: BillingOffReason };

export type BillingOffReason =
  | "switched_off"
  | "deployment_not_allowed"
  | "secret_key_missing"
  | "live_key_refused"
  | "secret_key_invalid"
  | "webhook_secret_missing"
  | "price_id_missing"
  | "app_url_invalid";

/** What the plan costs, for checks and for the words shown to people. */
export const EXTRA_CALENDAR_PRICE = {
  unitAmount: 100,
  currency: "usd",
  interval: "month",
  intervalCount: 1,
  label: "$1 USD per month",
} as const;

function appUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || url.search || url.hash) return null;
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
      return null;
    }
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export function billingGateFromEnv(
  env: Record<string, string | undefined>,
): BillingGate {
  const off = (reason: BillingOffReason): BillingGate => ({
    enabled: false,
    reason,
  });
  if (env.BILLING_ENABLED !== "on") return off("switched_off");
  if (env.REPLIT_DEPLOYMENT === "1") return off("deployment_not_allowed");

  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return off("secret_key_missing");
  if (/^(sk|rk)_live_/.test(secretKey)) return off("live_key_refused");
  if (!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(secretKey)) {
    return off("secret_key_invalid");
  }

  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret || !webhookSecret.startsWith("whsec_")) {
    return off("webhook_secret_missing");
  }

  const priceId = env.STRIPE_EXTRA_CALENDAR_PRICE_ID?.trim();
  if (!priceId || !/^price_[A-Za-z0-9]+$/.test(priceId)) {
    return off("price_id_missing");
  }

  const url = appUrl(env.BILLING_APP_URL);
  if (!url) return off("app_url_invalid");

  return {
    enabled: true,
    config: { secretKey, webhookSecret, priceId, appUrl: url, livemode: false },
  };
}

/** The subset of a Stripe Price we check before sending anyone to Checkout. */
export type PriceFacts = {
  id: string;
  active: boolean;
  livemode: boolean;
  currency: string;
  unit_amount: number | null;
  type: string;
  recurring: {
    interval: string;
    interval_count: number;
    usage_type: string;
  } | null;
};

/** Null if the price is exactly the advertised plan; otherwise why not. */
export function priceProblem(
  price: PriceFacts,
  config: Pick<BillingConfig, "priceId" | "livemode">,
): string | null {
  if (price.id !== config.priceId) return "price_id_mismatch";
  if (price.livemode !== config.livemode) return "price_mode_mismatch";
  if (!price.active) return "price_inactive";
  if (price.type !== "recurring" || !price.recurring) return "price_not_recurring";
  if (price.currency !== EXTRA_CALENDAR_PRICE.currency) return "price_currency";
  if (price.unit_amount !== EXTRA_CALENDAR_PRICE.unitAmount) return "price_amount";
  if (
    price.recurring.interval !== EXTRA_CALENDAR_PRICE.interval ||
    price.recurring.interval_count !== EXTRA_CALENDAR_PRICE.intervalCount
  ) {
    return "price_interval";
  }
  if (price.recurring.usage_type !== "licensed") return "price_usage_type";
  return null;
}
