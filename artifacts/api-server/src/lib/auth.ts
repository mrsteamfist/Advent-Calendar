/**
 * Replit Auth (OpenID Connect, authorization code + PKCE).
 * Routes: GET /api/login, GET /api/callback, GET /api/logout.
 * Only the user id is kept in the session; profile data lives in `users`.
 */
import type { NextFunction, Request, Response } from "express";
import { Router, type IRouter } from "express";
import * as client from "openid-client";
import { eq } from "drizzle-orm";
import { db, usersTable, type User } from "@workspace/db";
import { logger } from "./logger";
import { sendError } from "./http";
import {
  beginSignIn,
  completeSignIn,
  isProviderConfigured,
  type OAuthProviderId,
} from "./oauthProviders";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

let configPromise: Promise<client.Configuration> | null = null;

function oidcConfig(): Promise<client.Configuration> | null {
  const clientId = process.env["REPL_ID"];
  if (!clientId) return null;
  configPromise ??= client
    .discovery(
      new URL(process.env["ISSUER_URL"] ?? "https://replit.com/oidc"),
      clientId,
      undefined,
      // Public client with PKCE: Replit issues no client secret.
      client.None(),
    )
    .catch((err: unknown) => {
      configPromise = null; // retry on next request
      throw err;
    });
  return configPromise;
}

function baseUrl(req: Request): string {
  return `${req.protocol}://${req.get("host")}`;
}

/** Only allow same-site relative paths as post-login destinations. */
function safeReturnTo(value: unknown): string {
  return typeof value === "string" && /^\/(?!\/)/.test(value) ? value : "/";
}

export const authRouter: IRouter = Router();

authRouter.get("/login", async (req, res) => {
  const configP = oidcConfig();
  if (!configP) {
    sendError(
      res,
      503,
      "auth_unavailable",
      "Sign-in is only available on Replit (REPL_ID is not set).",
    );
    return;
  }
  const config = await configP;
  const codeVerifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  req.session.oidc = {
    codeVerifier,
    state,
    returnTo: safeReturnTo(req.query["returnTo"]),
  };

  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: `${baseUrl(req)}/api/callback`,
    scope: "openid email profile",
    code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: "S256",
    state,
    prompt: "login consent",
  });
  req.session.save(() => res.redirect(url.href));
});

authRouter.get("/callback", async (req, res) => {
  const configP = oidcConfig();
  const pending = req.session.oidc;
  if (!configP || !pending) {
    res.redirect("/api/login");
    return;
  }
  const config = await configP;
  try {
    const tokens = await client.authorizationCodeGrant(
      config,
      new URL(req.originalUrl, baseUrl(req)),
      { pkceCodeVerifier: pending.codeVerifier, expectedState: pending.state },
    );
    const claims = tokens.claims();
    if (!claims?.sub) throw new Error("ID token has no subject");

    const first =
      typeof claims["first_name"] === "string" ? claims["first_name"] : "";
    const last =
      typeof claims["last_name"] === "string" ? claims["last_name"] : "";
    const profile = {
      email: typeof claims["email"] === "string" ? claims["email"] : null,
      displayName: `${first} ${last}`.trim(),
      profileImageUrl:
        typeof claims["profile_image_url"] === "string"
          ? claims["profile_image_url"]
          : null,
      updatedAt: new Date(),
    };
    await db
      .insert(usersTable)
      .values({ id: claims.sub, ...profile })
      .onConflictDoUpdate({ target: usersTable.id, set: profile });

    // New session id on sign-in to prevent session fixation.
    req.session.regenerate((err) => {
      if (err) {
        logger.error({ err }, "session regenerate failed");
        res.redirect("/");
        return;
      }
      req.session.userId = claims.sub;
      req.session.authProvider = "replit";
      req.session.save(() => res.redirect(pending.returnTo));
    });
  } catch (err) {
    logger.warn({ err }, "sign-in callback failed");
    delete req.session.oidc;
    res.redirect("/?signin=failed");
  }
});

authRouter.get("/logout", async (req, res) => {
  // Only Replit sessions end at Replit; older sessions predate the field.
  const viaReplit = (req.session.authProvider ?? "replit") === "replit";
  const configP = viaReplit ? oidcConfig() : null;
  req.session.destroy(async () => {
    res.clearCookie("dbd.sid");
    if (!configP) {
      res.redirect("/");
      return;
    }
    const config = await configP;
    const url = client.buildEndSessionUrl(config, {
      client_id: process.env["REPL_ID"] ?? "",
      post_logout_redirect_uri: `${baseUrl(req)}/`,
    });
    res.redirect(url.href);
  });
});

/** Sign-in options that are configured, Replit first. */
authRouter.get("/auth/providers", (_req, res) => {
  const providers: { id: string; label: string; loginUrl: string }[] = [];
  if (process.env["REPL_ID"]) {
    providers.push({ id: "replit", label: "Replit", loginUrl: "/api/login" });
  }
  if (isProviderConfigured("google")) {
    providers.push({ id: "google", label: "Google", loginUrl: "/api/auth/google/login" });
  }
  if (isProviderConfigured("apple")) {
    providers.push({ id: "apple", label: "Apple", loginUrl: "/api/auth/apple/login" });
  }
  res.set("Cache-Control", "no-store");
  res.json({ providers });
});

function providerParam(value: unknown): OAuthProviderId | null {
  return value === "google" || value === "apple" ? value : null;
}

authRouter.get("/auth/:provider/login", async (req, res) => {
  const provider = providerParam(req.params["provider"]);
  if (!provider || !isProviderConfigured(provider)) {
    sendError(res, 404, "not_found", "That sign-in option isn't available.");
    return;
  }
  try {
    const url = await beginSignIn(
      provider,
      req,
      res,
      `${baseUrl(req)}/api/auth/${provider}/callback`,
      safeReturnTo(req.query["returnTo"]),
    );
    if (!url) throw new Error("not configured");
    req.session.save(() => res.redirect(url.href));
  } catch (err) {
    logger.error({ err, provider }, "sign-in start failed");
    sendError(res, 503, "auth_unavailable", "Sign-in is temporarily unavailable.");
  }
});

/** Shared end of Google/Apple sign-in: upsert the account, new session. */
async function finishProviderSignIn(
  provider: OAuthProviderId,
  req: Request,
  res: Response,
) {
  try {
    const profile = await completeSignIn(
      provider,
      req,
      res,
      new URL(req.originalUrl, baseUrl(req)),
    );
    const now = new Date();
    await db
      .insert(usersTable)
      .values({
        id: profile.userId,
        email: profile.email,
        displayName: profile.displayName,
        profileImageUrl: profile.profileImageUrl,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: usersTable.id,
        set: {
          email: profile.email,
          profileImageUrl: profile.profileImageUrl,
          // Apple sends the name only once; don't erase it later.
          ...(profile.displayName ? { displayName: profile.displayName } : {}),
          updatedAt: now,
        },
      });
    // New session id on sign-in to prevent session fixation.
    req.session.regenerate((err) => {
      if (err) {
        logger.error({ err }, "session regenerate failed");
        res.redirect("/?signin=failed");
        return;
      }
      req.session.userId = profile.userId;
      req.session.authProvider = provider;
      req.session.save(() => res.redirect(profile.returnTo));
    });
  } catch (err) {
    logger.warn({ err, provider }, "sign-in callback failed");
    res.redirect("/?signin=failed");
  }
}

authRouter.get("/auth/google/callback", (req, res) => {
  void finishProviderSignIn("google", req, res);
});

// Apple returns with a form POST (response_mode=form_post).
authRouter.post("/auth/apple/callback", (req, res) => {
  void finishProviderSignIn("apple", req, res);
});

/** 401 unless signed in; loads `req.user`. */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const userId = req.session.userId;
  if (!userId) {
    sendError(res, 401, "unauthorized", "Sign in required.");
    return;
  }
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId));
  if (!user) {
    req.session.destroy(() =>
      sendError(res, 401, "unauthorized", "Sign in required."),
    );
    return;
  }
  req.user = user;
  next();
}
