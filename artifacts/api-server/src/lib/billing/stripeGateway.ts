/**
 * The Stripe calls billing makes, behind a small interface so the tests can
 * use an in-memory fake. Production uses the official `stripe` SDK.
 * Webhook signatures are always verified with the SDK (see webhook.ts),
 * never through this interface, so the fake can't weaken verification.
 */
import Stripe from "stripe";
import type { BillingConfig, PriceFacts } from "./config";
import type { InvoiceFacts, SubscriptionFacts } from "./rules";

export type CheckoutSessionFacts = {
  id: string;
  url: string | null;
  status: string | null;
  subscription: string | { id: string } | null;
};

export interface StripeGateway {
  retrievePrice(priceId: string): Promise<PriceFacts>;
  createCustomer(
    input: { userId: string; email: string | null },
    idempotencyKey: string,
  ): Promise<{ id: string; livemode: boolean }>;
  listSubscriptions(customerId: string): Promise<SubscriptionFacts[]>;
  /** Null if Stripe no longer has it. */
  retrieveSubscription(id: string): Promise<SubscriptionFacts | null>;
  retrieveInvoice(id: string): Promise<InvoiceFacts>;
  createCheckoutSession(input: {
    customerId: string;
    userId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<CheckoutSessionFacts>;
  retrieveCheckoutSession(id: string): Promise<CheckoutSessionFacts>;
  expireCheckoutSession(id: string): Promise<void>;
  createPortalSession(input: {
    customerId: string;
    returnUrl: string;
  }): Promise<{ url: string }>;
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError &&
    error.code === "resource_missing"
  );
}

export function sdkGateway(config: BillingConfig): StripeGateway {
  const stripe = new Stripe(config.secretKey, {
    maxNetworkRetries: 2,
    appInfo: { name: "my-advent-calendar" },
  });
  return {
    async retrievePrice(priceId) {
      return (await stripe.prices.retrieve(priceId)) as unknown as PriceFacts;
    },
    async createCustomer({ userId, email }, idempotencyKey) {
      const customer = await stripe.customers.create(
        {
          ...(email ? { email } : {}),
          metadata: { app_user_id: userId },
        },
        { idempotencyKey },
      );
      return { id: customer.id, livemode: customer.livemode };
    },
    async listSubscriptions(customerId) {
      const list = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 100,
      });
      return list.data as unknown as SubscriptionFacts[];
    },
    async retrieveSubscription(id) {
      try {
        return (await stripe.subscriptions.retrieve(
          id,
        )) as unknown as SubscriptionFacts;
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async retrieveInvoice(id) {
      return (await stripe.invoices.retrieve(id)) as unknown as InvoiceFacts;
    },
    async createCheckoutSession(input) {
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: input.customerId,
        client_reference_id: input.userId,
        line_items: [{ price: input.priceId, quantity: 1 }],
        metadata: { app_user_id: input.userId },
        subscription_data: { metadata: { app_user_id: input.userId } },
        allow_promotion_codes: false,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      });
      return session as unknown as CheckoutSessionFacts;
    },
    async retrieveCheckoutSession(id) {
      return (await stripe.checkout.sessions.retrieve(
        id,
      )) as unknown as CheckoutSessionFacts;
    },
    async expireCheckoutSession(id) {
      await stripe.checkout.sessions.expire(id);
    },
    async createPortalSession({ customerId, returnUrl }) {
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
      });
      return { url: session.url };
    },
  };
}

let gatewayOverride: StripeGateway | null = null;
let cached: { key: string; gateway: StripeGateway } | null = null;

export function stripeGateway(config: BillingConfig): StripeGateway {
  if (gatewayOverride) return gatewayOverride;
  if (cached?.key !== config.secretKey) {
    cached = { key: config.secretKey, gateway: sdkGateway(config) };
  }
  return cached.gateway;
}

/** Tests only: route every Stripe call to a fake. */
export function setStripeGatewayForTests(gateway: StripeGateway | null) {
  gatewayOverride = gateway;
}

/** Verify a webhook's signature and parse it, with the official SDK. */
export function verifyWebhookEvent(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string,
): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
}
