/**
 * Billing end to end, MOCK STRIPE ONLY: the real Express app, routes and SQL
 * against an in-memory Postgres (PGlite), with Stripe's API replaced by an
 * in-memory fake. Webhook signatures are generated and verified with the
 * official SDK, so the signature path is the production one. This does not
 * talk to Stripe; see docs/billing-stripe.md for the test-mode run.
 *
 * Covers: the off-by-default gate; price checks; checkout, open-session
 * expiry and duplicate-subscription refusal; invoice.paid before
 * checkout.session.completed; replays, re-deliveries and concurrent
 * duplicates; renewal without rollover; failed and late renewal;
 * cancellation keeping calendars; stale out-of-order events; wrong-mode and
 * unknown-customer events; account isolation; and spending an allowance only
 * in the transaction that saves a calendar, including under concurrency.
 * Together with the free limit (one calendar per rolling 25 days): the free
 * calendar is spent first, a paid one only when the free one is used, a paid
 * one never moves the next free date, retries never spend twice, and with
 * billing off the free limit behaves exactly as before.
 */
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import Stripe from "stripe";
import type { StripeGateway } from "./lib/billing/stripeGateway.ts";
import type { InvoiceFacts, SubscriptionFacts } from "./lib/billing/rules.ts";
import type { PriceFacts } from "./lib/billing/config.ts";

type Json = Record<string, any>;

const WEBHOOK_SECRET = "whsec_test_e2e_secret";
const PRICE_ID = "price_extraCalendar";
const BILLING_ENV = {
  BILLING_ENABLED: "on",
  STRIPE_SECRET_KEY: "sk_test_fakeForE2E",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_EXTRA_CALENDAR_PRICE_ID: PRICE_ID,
  BILLING_APP_URL: "https://advent.example.test",
};
const DAY = 86400;

let pglite: PGlite;
let socketServer: PGLiteSocketServer;
let httpServer: Server;
let baseUrl: string;
let closePool: () => Promise<void>;
let dbMod: typeof import("@workspace/db");
let service: typeof import("./lib/billing/service.ts");
let waitForGeneration: (calendarId: string) => Promise<void>;
let setGenerationClient: (client: unknown) => void;

/** Fake AI in the generator's JSON shape (challenge calendars only). */
const fakeAi = {
  images: { async generate() { return { data: [{ b64_json: Buffer.from("png").toString("base64") }] }; } },
  chat: {
    completions: {
      async create(params: { messages: { content: string }[] }) {
        const prompt = params.messages.map((m) => m.content).join("\n");
        const day = Number(/Day to generate: Day (\d+)/.exec(prompt)?.[1]);
        return { choices: [{ message: { content: JSON.stringify({
          title: `Day ${day}`, body: `Body ${day}.`,
          content: { steps: [`Step for day ${day}`], completionCue: `Done ${day}` },
        }) } }] };
      },
    },
  },
};

/** In-memory Stripe: just enough state for the billing code paths. */
class FakeStripe implements StripeGateway {
  price: PriceFacts = {
    id: PRICE_ID,
    active: true,
    livemode: false,
    currency: "usd",
    unit_amount: 100,
    type: "recurring",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  customers = new Map<string, { id: string; metadata: Json; email: string | null }>();
  subscriptions = new Map<string, SubscriptionFacts>();
  invoices = new Map<string, InvoiceFacts>();
  sessions = new Map<string, { id: string; url: string; status: string; subscription: string | null; customer: string; params: Json }>();
  portalCalls: Json[] = [];
  calls: string[] = [];
  private seq = 0;
  private idempotency = new Map<string, string>();
  next(prefix: string) {
    return `${prefix}_${++this.seq}`;
  }

  async retrievePrice() {
    this.calls.push("retrievePrice");
    return this.price;
  }
  async createCustomer(input: { userId: string; email: string | null }, key: string) {
    this.calls.push("createCustomer");
    const existing = this.idempotency.get(key);
    if (existing) return { id: existing, livemode: false };
    const id = this.next("cus");
    this.customers.set(id, { id, metadata: { app_user_id: input.userId }, email: input.email });
    this.idempotency.set(key, id);
    return { id, livemode: false };
  }
  async listSubscriptions(customerId: string) {
    return [...this.subscriptions.values()].filter((s) => s.customer === customerId);
  }
  async retrieveSubscription(id: string) {
    return this.subscriptions.get(id) ?? null;
  }
  async retrieveInvoice(id: string) {
    const inv = this.invoices.get(id);
    if (!inv) throw new Error(`no such invoice ${id}`);
    return inv;
  }
  async createCheckoutSession(input: Json) {
    this.calls.push("createCheckoutSession");
    const id = this.next("cs_test");
    const session = { id, url: `https://checkout.stripe.test/${id}`, status: "open", subscription: null, customer: input.customerId, params: input };
    this.sessions.set(id, session);
    return session;
  }
  async retrieveCheckoutSession(id: string) {
    return this.sessions.get(id)!;
  }
  async expireCheckoutSession(id: string) {
    this.calls.push(`expire:${id}`);
    const s = this.sessions.get(id)!;
    if (s.status !== "open") throw new Error("only open sessions can be expired");
    s.status = "expired";
  }
  async createPortalSession(input: { customerId: string; returnUrl: string }) {
    this.portalCalls.push(input);
    return { url: `https://billing.stripe.test/p/${input.customerId}` };
  }

  // ---- helpers that play the customer's side in Stripe

  /** The customer pays in Checkout: subscription + first paid invoice. */
  completeCheckout(sessionId: string, periodStart: number) {
    const session = this.sessions.get(sessionId)!;
    const sub = this.makeSubscription(session.customer, periodStart);
    session.status = "complete";
    session.subscription = sub.id;
    const inv = this.makeInvoice(sub, "subscription_create", periodStart, "paid");
    return { session, sub, inv };
  }
  makeSubscription(customer: string, periodStart: number, status = "active") {
    const sub: SubscriptionFacts = {
      id: this.next("sub"),
      customer,
      status,
      cancel_at_period_end: false,
      livemode: false,
      created: periodStart + this.seq, // strictly increasing
      items: { data: [{ price: { id: PRICE_ID }, current_period_end: periodStart + 30 * DAY }] },
    };
    this.subscriptions.set(sub.id, sub);
    return sub;
  }
  makeInvoice(sub: SubscriptionFacts, reason: string, periodStart: number, status: string, amount = 100) {
    const inv: InvoiceFacts = {
      id: this.next("in"),
      status,
      livemode: false,
      customer: sub.customer,
      billing_reason: reason,
      amount_paid: status === "paid" ? amount : 0,
      currency: "usd",
      parent: { subscription_details: { subscription: sub.id } },
      lines: {
        data: [{
          amount,
          period: { start: periodStart, end: periodStart + 30 * DAY },
          pricing: { price_details: { price: PRICE_ID } },
          parent: { subscription_item_details: { subscription: sub.id, proration: false } },
        }],
      },
    };
    this.invoices.set(inv.id, inv);
    return inv;
  }
}

let fake: FakeStripe;
let eventSeq = 0;

function signedEvent(type: string, object: Json, opts: { id?: string; livemode?: boolean } = {}) {
  const event = {
    id: opts.id ?? `evt_${++eventSeq}`,
    object: "event",
    type,
    livemode: opts.livemode ?? false,
    created: Math.floor(Date.now() / 1000),
    data: { object },
  };
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return { event, payload, signature };
}

async function deliver(type: string, object: Json, opts: { id?: string; livemode?: boolean; signature?: string } = {}) {
  const { event, payload, signature } = signedEvent(type, object, opts);
  const res = await fetch(`${baseUrl}/api/billing/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": opts.signature ?? signature },
    body: payload,
  });
  return { status: res.status, body: await res.json(), eventId: event.id };
}

async function api(method: string, path: string, user?: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(user ? { "x-test-user-id": user } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

async function eventOutcome(eventId: string) {
  const { stripeEventsTable, db } = dbMod;
  const { eq } = await import("drizzle-orm");
  const [row] = await db.select().from(stripeEventsTable).where(eq(stripeEventsTable.eventId, eventId));
  return row?.outcome;
}

async function allowances(userId: string) {
  const { calendarAllowancesTable, db } = dbMod;
  const { eq } = await import("drizzle-orm");
  return db.select().from(calendarAllowancesTable).where(eq(calendarAllowancesTable.userId, userId));
}

/** What the create route will do once wired: save a calendar and spend in one transaction. */
async function saveCalendarSpendingAllowance(userId: string, now: Date, failAfterSpend = false) {
  const { db, calendarsTable } = dbMod;
  const { sql } = await import("drizzle-orm");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const [calendar] = await tx.insert(calendarsTable).values({
      ownerId: userId, title: "Paid extra", goal: "Practice", type: "challenge", theme: { name: "Pine" }, dayCount: 12,
    }).returning();
    const spent = await service.consumeAllowance(tx, { userId, calendarId: calendar.id, now });
    if (!spent) throw new Error("no allowance");
    if (failAfterSpend) throw new Error("simulated failure after spending");
    return { calendarId: calendar.id, allowanceId: spent };
  });
}

function setBillingEnv(on: boolean) {
  for (const [k, v] of Object.entries(BILLING_ENV)) {
    if (on) process.env[k] = v;
    else delete process.env[k];
  }
}

async function applySchema(db: PGlite) {
  const { generateDrizzleJson, generateMigration } = await import("drizzle-kit/api");
  const schema = await import("@workspace/db/schema");
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema as Record<string, unknown>),
  );
  for (const statement of statements) await db.exec(statement);
}

before(async () => {
  pglite = await PGlite.create();
  await applySchema(pglite);
  socketServer = new PGLiteSocketServer({ db: pglite, host: "127.0.0.1", port: 0, maxConnections: 10 });
  await socketServer.start();
  process.env["DATABASE_URL"] = `postgresql://postgres:postgres@${socketServer.getServerConn()}/postgres?sslmode=disable`;
  process.env["NODE_ENV"] = "test";
  process.env["LOG_LEVEL"] = "silent";
  process.env["DATABASE_POOL_MAX"] = "1";
  delete process.env["REPLIT_DEPLOYMENT"];
  setBillingEnv(false);

  const { default: app } = await import("./app.ts");
  dbMod = await import("@workspace/db");
  service = await import("./lib/billing/service.ts");
  const gateway = await import("./lib/billing/stripeGateway.ts");
  const generator = await import("./lib/generator.ts");
  const moderation = await import("./lib/moderation.ts");
  const calendarGeneration = await import("./lib/calendarGeneration.ts");
  generator.setGenerationClientForTests(fakeAi);
  setGenerationClient = generator.setGenerationClientForTests as (client: unknown) => void;
  calendarGeneration.setGenerationRetryDelayForTests(0);
  waitForGeneration = calendarGeneration.waitForCalendarGeneration;
  moderation.setModerationEvaluatorForTests(async () => ({ nsfw: 0, inappropriateLanguage: 0, dangerous: 0 }));
  fake = new FakeStripe();
  gateway.setStripeGatewayForTests(fake);
  closePool = () => dbMod.pool.end();
  httpServer = await new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer?.close(resolve));
  await closePool?.();
  await socketServer?.stop();
  await pglite?.close();
});

describe("billing is off by default", () => {
  it("hides every billing route, including the webhook", async () => {
    setBillingEnv(false);
    assert.equal((await api("GET", "/billing/status", "user_off")).status, 404);
    assert.equal((await api("GET", "/billing/status")).status, 404);
    assert.equal((await api("POST", "/billing/checkout", "user_off")).status, 404);
    assert.equal((await api("POST", "/billing/portal", "user_off")).status, 404);
    const hook = await deliver("invoice.paid", { id: "in_x" });
    assert.equal(hook.status, 404);
    assert.deepEqual(fake.calls, []);
  });

  it("stays off with a live key or in a published deployment", async () => {
    setBillingEnv(true);
    process.env.STRIPE_SECRET_KEY = "sk_live_nope";
    assert.equal((await api("GET", "/billing/status", "user_off")).status, 404);
    process.env.STRIPE_SECRET_KEY = BILLING_ENV.STRIPE_SECRET_KEY;
    process.env.REPLIT_DEPLOYMENT = "1";
    assert.equal((await api("GET", "/billing/status", "user_off")).status, 404);
    delete process.env.REPLIT_DEPLOYMENT;
    setBillingEnv(false);
  });
});

describe("billing lifecycle (mock Stripe)", () => {
  const alice = "user_alice";
  const bob = "user_bob";
  const now = Math.floor(Date.now() / 1000);
  const period1 = now - DAY; // current paid month: [now-1d, now+29d)
  let checkoutSessionId: string;
  let sub: SubscriptionFacts;
  let firstInvoice: InvoiceFacts;
  let firstEventId: string;

  beforeEach(() => setBillingEnv(true));

  it("requires sign-in when on, and starts with nothing", async () => {
    assert.equal((await api("GET", "/billing/status")).status, 401);
    const status = await api("GET", "/billing/status", alice);
    assert.equal(status.status, 200);
    assert.deepEqual(status.body, {
      priceLabel: "$1 USD per month",
      subscription: null,
      extraCalendars: { available: 0, expiresAt: null },
      canSubscribe: true,
      canManage: false,
    });
    assert.equal((await api("POST", "/billing/portal", alice)).status, 404);
  });

  it("refuses checkout when the Stripe price isn't exactly $1/month", async () => {
    fake.price = { ...fake.price, unit_amount: 500 };
    const res = await api("POST", "/billing/checkout", alice);
    assert.equal(res.status, 503);
    assert.equal(res.body.error, "billing_unavailable");
    assert.equal(fake.calls.includes("createCheckoutSession"), false);
    fake.price = { ...fake.price, unit_amount: 100 };
  });

  it("opens Stripe Checkout for the signed-in user only", async () => {
    const res = await api("POST", "/billing/checkout", alice);
    assert.equal(res.status, 200);
    const session = [...fake.sessions.values()].at(-1)!;
    checkoutSessionId = session.id;
    assert.equal(res.body.url, session.url);
    assert.equal(session.params.userId, alice);
    assert.equal(session.params.priceId, PRICE_ID);
    assert.equal(session.params.successUrl, "https://advent.example.test/dashboard?billing=success");
    const customer = fake.customers.get(session.customer)!;
    assert.equal(customer.metadata.app_user_id, alice);
  });

  it("expires the earlier open session when checkout is started again", async () => {
    const res = await api("POST", "/billing/checkout", alice);
    assert.equal(res.status, 200);
    assert.equal(fake.sessions.get(checkoutSessionId)!.status, "expired");
    checkoutSessionId = [...fake.sessions.values()].at(-1)!.id;
    assert.equal(fake.customers.size, 1, "one Stripe customer per user");
  });

  it("grants when invoice.paid arrives before checkout.session.completed", async () => {
    const paid = fake.completeCheckout(checkoutSessionId, period1);
    sub = paid.sub;
    firstInvoice = paid.inv;
    const hook = await deliver("invoice.paid", { id: firstInvoice.id, customer: sub.customer });
    firstEventId = hook.eventId;
    assert.equal(hook.status, 200);
    assert.equal(await eventOutcome(hook.eventId), "applied: granted");

    const done = await deliver("checkout.session.completed", { id: checkoutSessionId, customer: sub.customer, subscription: sub.id });
    assert.equal(done.status, 200);

    const status = await api("GET", "/billing/status", alice);
    assert.equal(status.body.subscription.status, "active");
    assert.equal(status.body.extraCalendars.available, 1);
    assert.equal(status.body.extraCalendars.expiresAt, new Date((period1 + 30 * DAY) * 1000).toISOString());
    assert.equal(status.body.canSubscribe, false);
    assert.equal(status.body.canManage, true);
  });

  it("ignores replays, re-deliveries and concurrent duplicates", async () => {
    const replay = await deliver("invoice.paid", { id: firstInvoice.id, customer: sub.customer }, { id: firstEventId });
    assert.equal(replay.status, 200);
    const redelivered = await deliver("invoice.payment_succeeded", { id: firstInvoice.id, customer: sub.customer });
    assert.equal(await eventOutcome(redelivered.eventId), "applied: already_granted");
    const concurrentId = "evt_concurrent_dup";
    const results = await Promise.all(
      Array.from({ length: 5 }, () => deliver("invoice.paid", { id: firstInvoice.id }, { id: concurrentId })),
    );
    assert.ok(results.every((r) => r.status === 200));
    assert.equal((await allowances(alice)).length, 1);
  });

  it("rejects unsigned or tampered webhooks", async () => {
    const unsigned = await fetch(`${baseUrl}/api/billing/webhook`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(unsigned.status, 400);
    const { signature } = signedEvent("invoice.paid", { id: firstInvoice.id });
    const tampered = await deliver("invoice.paid", { id: firstInvoice.id }, { signature });
    assert.equal(tampered.status, 400);
    const wrongSecret = Stripe.webhooks.generateTestHeaderString({ payload: "{}", secret: "whsec_other" });
    const forged = await fetch(`${baseUrl}/api/billing/webhook`, { method: "POST", headers: { "stripe-signature": wrongSecret }, body: "{}" });
    assert.equal(forged.status, 400);
  });

  it("refuses a second subscription", async () => {
    const res = await api("POST", "/billing/checkout", alice);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "subscription_exists");
  });

  it("opens the customer portal for the right customer", async () => {
    const res = await api("POST", "/billing/portal", alice);
    assert.equal(res.status, 200);
    assert.equal(fake.portalCalls.at(-1)!.customerId, sub.customer);
    assert.equal(fake.portalCalls.at(-1)!.returnUrl, "https://advent.example.test/dashboard");
  });

  it("keeps accounts apart", async () => {
    const status = await api("GET", "/billing/status", bob);
    assert.equal(status.body.subscription, null);
    assert.equal(status.body.extraCalendars.available, 0);
    assert.equal((await api("POST", "/billing/portal", bob)).status, 404);
    await assert.rejects(saveCalendarSpendingAllowance(bob, new Date()), /no allowance/);
    // An event for a customer this app never created changes nothing.
    const strangerSub = fake.makeSubscription("cus_stranger", period1);
    const strangerInv = fake.makeInvoice(strangerSub, "subscription_create", period1, "paid");
    const hook = await deliver("invoice.paid", { id: strangerInv.id });
    assert.equal(hook.status, 200);
    assert.equal(await eventOutcome(hook.eventId), "ignored: unknown_customer");
    fake.subscriptions.delete(strangerSub.id);
  });

  it("ignores live-mode events in test mode", async () => {
    const hook = await deliver("invoice.paid", { id: firstInvoice.id }, { livemode: true });
    assert.equal(await eventOutcome(hook.eventId), "ignored: mode_mismatch");
  });

  it("spends nothing when the calendar save fails", async () => {
    await assert.rejects(saveCalendarSpendingAllowance(alice, new Date(), true), /simulated failure/);
    const [row] = await allowances(alice);
    assert.equal(row.consumedAt, null);
    const { calendarsTable, db } = dbMod;
    const { eq } = await import("drizzle-orm");
    assert.equal((await db.select().from(calendarsTable).where(eq(calendarsTable.ownerId, alice))).length, 0);
  });

  it("spends exactly one allowance under concurrent creates", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => saveCalendarSpendingAllowance(alice, new Date())),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    assert.equal(ok.length, 1);
    const [row] = await allowances(alice);
    assert.equal(row.calendarId, (ok[0] as PromiseFulfilledResult<{ calendarId: string }>).value.calendarId);
    assert.equal((await api("GET", "/billing/status", alice)).body.extraCalendars.available, 0);
  });

  it("does not roll an unused month over into the next", async () => {
    const period2 = period1 + 30 * DAY;
    const inv2 = fake.makeInvoice(sub, "subscription_cycle", period2, "paid");
    sub.items.data[0].current_period_end = period2 + 30 * DAY;
    assert.equal((await deliver("invoice.paid", { id: inv2.id })).status, 200);
    const inMonth2 = new Date((period2 + DAY) * 1000);
    assert.equal((await service.availableAllowance(dbMod.db, alice, inMonth2)).available, 1);
    // Month 2's calendar is unused; in month 3 (unpaid) nothing carries over.
    const inMonth3 = new Date((period2 + 31 * DAY) * 1000);
    assert.equal((await service.availableAllowance(dbMod.db, alice, inMonth3)).available, 0);
    // And month 2's calendar can't be spent early, during month 1.
    assert.equal((await service.availableAllowance(dbMod.db, alice, new Date())).available, 0);
  });

  it("grants nothing for a failed renewal, then grants when it is paid late", async () => {
    const period3 = period1 + 60 * DAY;
    const inv3 = fake.makeInvoice(sub, "subscription_cycle", period3, "open");
    sub.status = "past_due";
    const failed = await deliver("invoice.payment_failed", { id: inv3.id, customer: sub.customer, parent: inv3.parent });
    assert.equal(await eventOutcome(failed.eventId), "applied: payment_failed");
    // A stray invoice.paid for an unpaid invoice grants nothing either.
    const stray = await deliver("invoice.paid", { id: inv3.id });
    assert.equal(await eventOutcome(stray.eventId), "applied: invoice_not_paid");
    assert.equal((await allowances(alice)).length, 2);
    const status = await api("GET", "/billing/status", alice);
    assert.equal(status.body.subscription.status, "past_due");
    assert.equal(status.body.canSubscribe, false);

    inv3.status = "paid";
    inv3.amount_paid = 100;
    sub.status = "active";
    const late = await deliver("invoice.paid", { id: inv3.id });
    assert.equal(await eventOutcome(late.eventId), "applied: granted");
    assert.equal((await allowances(alice)).length, 3);
  });

  it("is not rolled back by a stale, out-of-order event", async () => {
    sub.status = "canceled";
    await deliver("customer.subscription.deleted", { ...sub });
    // An older "updated" event arrives late with an active payload.
    await deliver("customer.subscription.updated", { ...sub, status: "active" });
    assert.equal((await api("GET", "/billing/status", alice)).body.subscription.status, "canceled");
  });

  it("keeps calendars and the paid month's allowance after cancellation", async () => {
    const { calendarsTable, db } = dbMod;
    const { eq, isNull, and } = await import("drizzle-orm");
    const owned = await db.select().from(calendarsTable).where(and(eq(calendarsTable.ownerId, alice), isNull(calendarsTable.deletedAt)));
    assert.equal(owned.length, 1);
    const status = await api("GET", "/billing/status", alice);
    assert.equal(status.body.canSubscribe, true);
    // Month 2 was paid before cancelling: still spendable during month 2.
    const inMonth2 = new Date((period1 + 31 * DAY) * 1000);
    assert.equal((await service.availableAllowance(db, alice, inMonth2)).available, 1);
  });

  it("can re-subscribe after cancelling, still with one customer", async () => {
    const res = await api("POST", "/billing/checkout", alice);
    assert.equal(res.status, 200);
    assert.equal(fake.customers.size, 1);
  });

  it("never grants twice for a duplicate subscription", async () => {
    // Simulate a duplicate made outside our checkout (e.g. in the Dashboard).
    sub.status = "active";
    await deliver("customer.subscription.updated", { id: sub.id, customer: sub.customer });
    const dup = fake.makeSubscription(sub.customer as string, period1);
    const dupInv = fake.makeInvoice(dup, "subscription_create", period1, "paid");
    const hook = await deliver("invoice.paid", { id: dupInv.id });
    assert.equal(await eventOutcome(hook.eventId), "ignored: duplicate_subscription");
    assert.equal((await allowances(alice)).length, 3);
  });
});

describe("paid extra calendars together with the free limit (mock Stripe)", () => {
  const now = Math.floor(Date.now() / 1000);
  const newCalendar = {
    title: "Sketching every day", goal: "Draw a little", type: "challenge",
    typeDetail: "Pencil only", dailyMinutes: 10, progressiveDifficulty: false,
    theme: { name: "Pine" },
  };
  const me = async (user: string) => (await api("GET", "/me", user)).body;
  /** Free calendars recorded (free_calendar_usages rows). */
  const counted = async (user: string) =>
    (await pglite.query<{ n: number }>("select count(*)::int as n from free_calendar_usages where user_id = $1", [user])).rows[0].n;
  const paidUsed = async (user: string) =>
    (await pglite.query<{ n: number }>("select count(*)::int as n from calendar_allowances where user_id = $1 and consumed_at is not null", [user])).rows[0].n;
  /** Start a Day 1 preview and wait for it. */
  const previewed = async (user: string, dayCount: 12 | 24 = 24) => {
    const res = await api("POST", "/previews", user, { ...newCalendar, dayCount });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await waitForGeneration(res.body.id);
    return res.body.id as string;
  };
  /** Approve Day 1 as seen (charges), without waiting. */
  const approveNow = async (user: string, id: string) => {
    const preview = await api("GET", `/previews/${id}`, user);
    return api("POST", `/previews/${id}/approve`, user, { previewVersion: preview.body.updatedAt });
  };
  /** Approve Day 1 and wait for the whole calendar. */
  const keep = async (user: string, id: string) => {
    const res = await approveNow(user, id);
    if (res.status === 201) await waitForGeneration(id);
    return res;
  };
  /** Subscribe `user` through checkout and deliver the paid first invoice. */
  const subscribe = async (user: string) => {
    assert.equal((await api("POST", "/billing/checkout", user)).status, 200);
    const session = [...fake.sessions.values()].at(-1)!;
    const { inv } = fake.completeCheckout(session.id, now - DAY);
    const hook = await deliver("invoice.paid", { id: inv.id });
    assert.equal(await eventOutcome(hook.eventId), "applied: granted");
  };

  beforeEach(() => setBillingEnv(true));

  it("spends the free calendar first, then the paid one, then blocks", async () => {
    const user = "user_together_a";
    await subscribe(user);
    assert.equal((await me(user)).canCreateCalendar, true);

    // 1st calendar: the free one, even though a paid one is ready.
    const first = await previewed(user, 24);
    assert.equal((await keep(user, first)).status, 201);
    assert.equal(await counted(user), 1);
    assert.equal(await paidUsed(user), 0);
    const freeNext = (await me(user)).nextEligibleGenerationAt;
    assert.ok(freeNext);

    // Free calendar used, paid one ready: creating is allowed.
    const meNow = await me(user);
    assert.equal(meNow.canCreateCalendar, true);
    assert.equal(meNow.createBlockedReason, null);

    // 2nd calendar (12 days): spends the paid one, not the free window.
    const second = await previewed(user, 12);
    assert.equal(await paidUsed(user), 0, "a preview spends nothing");
    assert.equal((await keep(user, second)).status, 201);
    assert.equal(await paidUsed(user), 1);
    assert.equal(await counted(user), 1, "no free-window row for a paid calendar");
    assert.equal((await me(user)).nextEligibleGenerationAt, freeNext, "next free date unchanged");
    const [row] = await allowances(user);
    assert.equal(row.calendarId, second);

    // Approving again, or finishing the calendar, never spends twice.
    // (A repeat sends the version the owner saw; Day 1 has not changed.)
    const seen = (await api("GET", `/calendars/${second}`, user)).body.approvedAt;
    const again = await api("POST", `/previews/${second}/approve`, user, { previewVersion: seen });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const retry = await api("POST", `/calendars/${second}/generate`, user);
    assert.equal(retry.status, 202);
    await waitForGeneration(second);
    assert.equal(await paidUsed(user), 1);
    assert.equal(await counted(user), 1);

    // Both used: blocked with the free limit's own answer.
    const after = await me(user);
    assert.equal(after.canCreateCalendar, false);
    assert.equal(after.createBlockedReason, "generation_interval");
    const blocked = await api("POST", "/previews", user, newCalendar);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, "generation_interval");
    assert.equal(blocked.body.nextEligibleAt, new Date(freeNext).toISOString());

    // Both calendars stay.
    const list = await api("GET", "/calendars", user);
    assert.deepEqual(list.body.map((c: Json) => c.id).sort(), [first, second].sort());
  });

  it("does not spend the paid calendar on a preview that is never approved", async () => {
    const user = "user_together_b";
    await subscribe(user);
    const first = await previewed(user);
    await keep(user, first);
    // A preview started on the paid calendar, then discarded.
    const draft = await previewed(user);
    assert.equal((await api("DELETE", `/previews/${draft}`, user)).status, 204);
    assert.equal(await paidUsed(user), 0);
    assert.equal((await me(user)).canCreateCalendar, true);
  });

  it("only one of two concurrent keeps can spend a single paid calendar", async () => {
    const user = "user_together_c";
    await subscribe(user);
    await keep(user, await previewed(user));
    const a = await previewed(user);
    const b = await previewed(user);
    const results = await Promise.all([approveNow(user, a), approveNow(user, b)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
    for (const id of [a, b]) await waitForGeneration(id);
    assert.equal(await paidUsed(user), 1);
  });

  it("leaves the free limit exactly as before when billing is off", async () => {
    const user = "user_together_d";
    await subscribe(user); // has a paid calendar ready
    await keep(user, await previewed(user));
    setBillingEnv(false);
    const after = await me(user);
    assert.equal(after.canCreateCalendar, false);
    assert.equal(after.createBlockedReason, "generation_interval");
    assert.equal((await api("POST", "/previews", user, newCalendar)).status, 403);
    assert.equal(await paidUsed(user), 0);
  });

  it("uses a paid calendar while the free one is unfinished, without moving the free reset", async () => {
    const user = "user_together_g";
    await subscribe(user);
    const free = await previewed(user, 24);
    const failing = {
      images: fakeAi.images,
      chat: { completions: { async create(params: { messages: { content: string }[] }) {
        if (params.messages.map((m) => m.content).join("\n").includes("Day to generate: Day 4 of")) throw new Error("outage");
        return fakeAi.chat.completions.create(params);
      } } },
    };
    setGenerationClient(failing);
    try {
      assert.equal((await keep(user, free)).status, 201);
    } finally {
      setGenerationClient(fakeAi);
    }
    const [usage] = (await pglite.query<{ approved_at: Date; reset_at: Date | null }>("select approved_at, reset_at from free_calendar_usages where user_id = $1", [user])).rows;
    assert.equal(usage.reset_at, null, "free calendar still pending");
    // The paid calendar is separate: usable now, and it writes no free record.
    assert.equal((await me(user)).canCreateCalendar, true);
    const paid = await previewed(user, 12);
    assert.equal((await keep(user, paid)).status, 201);
    assert.equal(await paidUsed(user), 1);
    assert.equal(await counted(user), 1);
    // Finishing the free calendar sets its reset from its own approval.
    assert.equal((await api("POST", `/calendars/${free}/generate`, user)).status, 202);
    await waitForGeneration(free);
    const [done] = (await pglite.query<{ reset_at: Date }>("select reset_at from free_calendar_usages where user_id = $1", [user])).rows;
    const { freeCalendarResetAt } = await import("./lib/freeMonth.ts");
    assert.equal(new Date(done.reset_at).toISOString(), freeCalendarResetAt(new Date(usage.approved_at)).toISOString());
  });

  it("never lets one account spend another's paid calendar", async () => {
    const payer = "user_together_e";
    const other = "user_together_f";
    await subscribe(payer);
    await keep(other, await previewed(other));
    assert.equal((await me(other)).canCreateCalendar, false);
    assert.equal((await api("POST", "/previews", other, newCalendar)).status, 403);
    assert.equal((await allowances(payer))[0].consumedAt, null);
  });
});
