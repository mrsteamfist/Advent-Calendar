import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { billingGateFromEnv, priceProblem, type PriceFacts } from "./config";
import {
  allowanceFromInvoice,
  chooseCalendarQuota,
  subscriptionIsOpen,
  type InvoiceFacts,
} from "./rules";

const ON = {
  BILLING_ENABLED: "on",
  STRIPE_SECRET_KEY: "sk_test_abc123",
  STRIPE_WEBHOOK_SECRET: "whsec_abc",
  STRIPE_EXTRA_CALENDAR_PRICE_ID: "price_123",
  BILLING_APP_URL: "https://example.replit.app/",
};

describe("billingGateFromEnv", () => {
  it("is off by default", () => {
    assert.deepEqual(billingGateFromEnv({}), {
      enabled: false,
      reason: "switched_off",
    });
    assert.equal(billingGateFromEnv({ ...ON, BILLING_ENABLED: "true" }).enabled, false);
  });

  it("turns on only with every test-mode setting", () => {
    const gate = billingGateFromEnv(ON);
    assert.ok(gate.enabled);
    assert.equal(gate.config.appUrl, "https://example.replit.app");
    assert.equal(gate.config.livemode, false);
    assert.ok(billingGateFromEnv({ ...ON, STRIPE_SECRET_KEY: "rk_test_x" }).enabled);
  });

  it("refuses live keys, deployments and bad settings", () => {
    const cases: Array<[Record<string, string | undefined>, string]> = [
      [{ STRIPE_SECRET_KEY: "sk_live_abc" }, "live_key_refused"],
      [{ STRIPE_SECRET_KEY: "rk_live_abc" }, "live_key_refused"],
      [{ STRIPE_SECRET_KEY: undefined }, "secret_key_missing"],
      [{ STRIPE_SECRET_KEY: "pk_test_abc" }, "secret_key_invalid"],
      [{ REPLIT_DEPLOYMENT: "1" }, "deployment_not_allowed"],
      [{ STRIPE_WEBHOOK_SECRET: "" }, "webhook_secret_missing"],
      [{ STRIPE_EXTRA_CALENDAR_PRICE_ID: "prod_123" }, "price_id_missing"],
      [{ BILLING_APP_URL: "http://example.com" }, "app_url_invalid"],
      [{ BILLING_APP_URL: "https://example.com/?next=evil" }, "app_url_invalid"],
      [{ BILLING_APP_URL: "javascript:alert(1)" }, "app_url_invalid"],
    ];
    for (const [patch, reason] of cases) {
      assert.deepEqual(
        billingGateFromEnv({ ...ON, ...patch }),
        { enabled: false, reason },
        JSON.stringify(patch),
      );
    }
    assert.ok(billingGateFromEnv({ ...ON, BILLING_APP_URL: "http://localhost:5173" }).enabled);
  });
});

const goodPrice: PriceFacts = {
  id: "price_123",
  active: true,
  livemode: false,
  currency: "usd",
  unit_amount: 100,
  type: "recurring",
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
};

describe("priceProblem", () => {
  const config = { priceId: "price_123", livemode: false as const };
  it("accepts exactly $1.00 USD per month", () => {
    assert.equal(priceProblem(goodPrice, config), null);
  });
  it("rejects anything else", () => {
    const cases: Array<[Partial<PriceFacts>, string]> = [
      [{ id: "price_other" }, "price_id_mismatch"],
      [{ livemode: true }, "price_mode_mismatch"],
      [{ active: false }, "price_inactive"],
      [{ type: "one_time", recurring: null }, "price_not_recurring"],
      [{ currency: "eur" }, "price_currency"],
      [{ unit_amount: 199 }, "price_amount"],
      [{ recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } }, "price_interval"],
      [{ recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } }, "price_interval"],
      [{ recurring: { interval: "month", interval_count: 1, usage_type: "metered" } }, "price_usage_type"],
    ];
    for (const [patch, problem] of cases) {
      assert.equal(priceProblem({ ...goodPrice, ...patch }, config), problem);
    }
  });
});

const START = 1_800_000_000;
const END = START + 30 * 86400;

function invoice(patch: Partial<InvoiceFacts> = {}, line: Record<string, any> = {}): InvoiceFacts {
  return {
    id: "in_1",
    status: "paid",
    livemode: false,
    customer: "cus_1",
    billing_reason: "subscription_create",
    amount_paid: 100,
    currency: "usd",
    parent: { subscription_details: { subscription: "sub_1" } },
    lines: {
      data: [
        {
          amount: 100,
          period: { start: START, end: END },
          pricing: { price_details: { price: "price_123" } },
          parent: { subscription_item_details: { subscription: "sub_1", proration: false } },
          ...line,
        },
      ],
    },
    ...patch,
  };
}

describe("allowanceFromInvoice", () => {
  const config = { priceId: "price_123", livemode: false as const };

  it("grants one period for a paid invoice of the eligible price", () => {
    for (const billing_reason of ["subscription_create", "subscription_cycle"]) {
      const result = allowanceFromInvoice(invoice({ billing_reason }), config);
      assert.deepEqual(result, {
        ok: true,
        grant: {
          invoiceId: "in_1",
          customerId: "cus_1",
          subscriptionId: "sub_1",
          periodStart: new Date(START * 1000),
          periodEnd: new Date(END * 1000),
        },
      });
    }
  });

  it("grants nothing for unpaid, free, prorated, other-price or wrong-mode invoices", () => {
    const cases: Array<[InvoiceFacts, string]> = [
      [invoice({ status: "open" }), "invoice_not_paid"],
      [invoice({ status: "uncollectible" }), "invoice_not_paid"],
      [invoice({ livemode: true }), "mode_mismatch"],
      [invoice({ billing_reason: "subscription_update" }), "billing_reason_not_eligible"],
      [invoice({ billing_reason: "manual" }), "billing_reason_not_eligible"],
      [invoice({ parent: null }), "not_a_subscription_invoice"],
      [invoice({ currency: "eur" }), "currency"],
      [invoice({ amount_paid: 0 }), "amount_not_paid"],
      [invoice({}, { pricing: { price_details: { price: "price_other" } } }), "no_eligible_price_line"],
      [invoice({}, { parent: { subscription_item_details: { subscription: "sub_1", proration: true } } }), "no_eligible_price_line"],
      [invoice({}, { amount: 0 }), "no_eligible_price_line"],
      [invoice({}, { parent: { subscription_item_details: { subscription: "sub_2", proration: false } } }), "line_subscription_mismatch"],
      [invoice({}, { period: { start: END, end: END } }), "period_invalid"],
    ];
    for (const [inv, reason] of cases) {
      assert.deepEqual(allowanceFromInvoice(inv, config), { ok: false, reason });
    }
  });
});

describe("subscription and quota rules", () => {
  it("treats only ended subscriptions as free to re-subscribe", () => {
    for (const s of ["active", "trialing", "past_due", "unpaid", "incomplete", "paused"]) {
      assert.equal(subscriptionIsOpen(s), true, s);
    }
    for (const s of ["canceled", "incomplete_expired"]) {
      assert.equal(subscriptionIsOpen(s), false, s);
    }
  });

  it("spends the free calendar before an extra one", () => {
    assert.deepEqual(chooseCalendarQuota({ freeAvailable: true, allowanceAvailable: true }), { ok: true, source: "free" });
    assert.deepEqual(chooseCalendarQuota({ freeAvailable: false, allowanceAvailable: true }), { ok: true, source: "allowance" });
    assert.deepEqual(chooseCalendarQuota({ freeAvailable: false, allowanceAvailable: false }), { ok: false });
  });
});
