/**
 * Extra-calendar billing ($1/month, one extra calendar per paid month).
 * Every route here answers 404 unless billing is switched on and configured
 * for Stripe test mode (lib/billing/config.ts). See docs/billing-stripe.md.
 */
import express, {
  Router,
  type IRouter,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { requireAuth } from "../lib/clerkAuth";
import { sendError } from "../lib/http";
import { logger } from "../lib/logger";
import { billingGateFromEnv, type BillingConfig } from "../lib/billing/config";
import {
  billingStatus,
  processStripeEvent,
  startCheckout,
  startPortal,
  type WebhookEvent,
} from "../lib/billing/service";
import { stripeGateway, verifyWebhookEvent } from "../lib/billing/stripeGateway";

/** Read per request so tests (and a restart with new env) take effect. */
function enabledConfig(req: Request, res: Response): BillingConfig | null {
  const gate = billingGateFromEnv(process.env);
  if (!gate.enabled) {
    sendError(res, 404, "not_found", "Not found.");
    return null;
  }
  return gate.config;
}

function unavailable(res: Response, err: unknown, what: string) {
  logger.error({ err }, `billing: ${what} failed`);
  sendError(
    res,
    502,
    "billing_unavailable",
    "Payments are unavailable right now. Please try again in a few minutes.",
  );
}

const router: IRouter = Router();

// The gate runs before sign-in so a disabled feature looks absent to everyone.
const gate: RequestHandler = (req, res, next) => {
  if (enabledConfig(req, res)) next();
};
router.use("/billing", gate, requireAuth);

router.get("/billing/status", async (req, res) => {
  res.json(await billingStatus(req.dbUser!.id, new Date()));
});

router.post("/billing/checkout", async (req, res) => {
  const config = enabledConfig(req, res);
  if (!config) return;
  const claims = req.clerkSessionClaims;
  try {
    const result = await startCheckout(stripeGateway(config), config, {
      id: req.dbUser!.id,
      email: typeof claims?.email === "string" ? claims.email : null,
    });
    if (result.kind === "subscription_exists") {
      sendError(
        res,
        409,
        "subscription_exists",
        "You already have the extra-calendar plan. Use Manage billing to change or cancel it.",
      );
      return;
    }
    if (result.kind === "misconfigured") {
      logger.error({ problem: result.problem }, "billing: price check failed");
      sendError(
        res,
        503,
        "billing_unavailable",
        "Payments are unavailable right now. Please try again later.",
      );
      return;
    }
    res.json({ url: result.url });
  } catch (err) {
    unavailable(res, err, "checkout");
  }
});

router.post("/billing/portal", async (req, res) => {
  const config = enabledConfig(req, res);
  if (!config) return;
  try {
    const portal = await startPortal(stripeGateway(config), config, req.dbUser!.id);
    if (!portal) {
      sendError(res, 404, "not_found", "No billing account yet.");
      return;
    }
    res.json({ url: portal.url });
  } catch (err) {
    unavailable(res, err, "portal");
  }
});

export default router;

/**
 * POST /api/billing/webhook. Mounted in app.ts before the JSON body parser:
 * the signature is checked against the exact raw bytes Stripe sent.
 */
export const billingWebhook: RequestHandler[] = [
  (req, res, next) => {
    if (enabledConfig(req, res)) next();
  },
  express.raw({ type: "*/*", limit: "512kb" }),
  async (req, res) => {
    const config = billingGateFromEnv(process.env);
    if (!config.enabled) return;
    const signature = req.get("stripe-signature");
    if (!signature || !Buffer.isBuffer(req.body)) {
      sendError(res, 400, "validation_error", "Missing Stripe signature.");
      return;
    }
    let event: WebhookEvent;
    try {
      event = verifyWebhookEvent(
        req.body,
        signature,
        config.config.webhookSecret,
      ) as unknown as WebhookEvent;
    } catch {
      sendError(res, 400, "validation_error", "Invalid Stripe signature.");
      return;
    }
    try {
      const outcome = await processStripeEvent(
        event,
        stripeGateway(config.config),
        config.config,
      );
      logger.info({ eventId: event.id, type: event.type, outcome }, "stripe event");
      res.json({ received: true });
    } catch (err) {
      // Stripe retries non-2xx responses, with backoff, for up to three days.
      logger.error({ err, eventId: event.id, type: event.type }, "stripe event failed");
      sendError(res, 500, "internal_error", "Event not processed.");
    }
  },
];
