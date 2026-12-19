/**
 * Google and Sign in with Apple, next to Replit sign-in (lib/auth.ts).
 *
 * - Each provider is enabled only when all of its secrets are set; the
 *   sign-in page lists only enabled providers (GET /api/auth/providers).
 * - Accounts are keyed by provider and subject: `google:<sub>` and
 *   `apple:<sub>`. Replit accounts keep their existing id (the Replit
 *   subject). Accounts are never linked by email, including Apple's private
 *   relay addresses, so the same person signing in two ways has two accounts.
 * - Google: authorization code + PKCE (S256), state and nonce; the ID token
 *   is verified by openid-client against Google's discovered issuer and keys.
 * - Apple: authorization code with state and nonce, `form_post` response mode
 *   (needed for name/email), and a short-lived ES256 client secret signed with
 *   the team's key. Apple's callback is a cross-site POST, which doesn't carry
 *   the SameSite=Lax session cookie, so state/nonce travel in a separate signed,
 *   HttpOnly, Secure, SameSite=None cookie that lives ten minutes and is used
 *   once.
 *
 * Secrets (Replit Secrets; never in the repo): see docs/implementation-plan.md
 * "Sign-in providers".
 */
import { createHmac, createPrivateKey, sign, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import * as client from "openid-client";

export type OAuthProviderId = "google" | "apple";

type ProviderSettings = {
  id: OAuthProviderId;
  label: string;
  issuer: string;
  clientId: string;
};

const GOOGLE_ISSUER = "https://accounts.google.com";
const APPLE_ISSUER = "https://appleid.apple.com";

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** Google settings, or null when not fully configured. */
function googleSettings(): (ProviderSettings & { clientSecret: string }) | null {
  const clientId = env("GOOGLE_OAUTH_CLIENT_ID");
  const clientSecret = env("GOOGLE_OAUTH_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  return {
    id: "google",
    label: "Google",
    issuer: env("GOOGLE_ISSUER_URL") ?? GOOGLE_ISSUER,
    clientId,
    clientSecret,
  };
}

type AppleSettings = ProviderSettings & {
  teamId: string;
  keyId: string;
  privateKeyPem: string;
};

/** Apple settings, or null when not fully configured. */
function appleSettings(): AppleSettings | null {
  const clientId = env("APPLE_SIGNIN_SERVICES_ID");
  const teamId = env("APPLE_SIGNIN_TEAM_ID");
  const keyId = env("APPLE_SIGNIN_KEY_ID");
  // Replit Secrets often store a PEM on one line with literal "\n".
  const privateKeyPem = env("APPLE_SIGNIN_PRIVATE_KEY")?.replace(/\\n/g, "\n");
  if (!clientId || !teamId || !keyId || !privateKeyPem) return null;
  return {
    id: "apple",
    label: "Apple",
    issuer: env("APPLE_ISSUER_URL") ?? APPLE_ISSUER,
    clientId,
    teamId,
    keyId,
    privateKeyPem,
  };
}

export function isProviderConfigured(id: OAuthProviderId): boolean {
  return id === "google" ? googleSettings() !== null : appleSettings() !== null;
}

/**
 * Plain http issuers are allowed only on loopback, for the mock provider in
 * tests; anything else must be https (openid-client's default).
 */
function insecureAllowed(issuer: string): boolean {
  const url = new URL(issuer);
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  );
}

const discoveryCache = new Map<string, Promise<client.Configuration>>();

function discover(settings: ProviderSettings, auth: client.ClientAuth) {
  const key = `${settings.id}|${settings.issuer}|${settings.clientId}`;
  let pending = discoveryCache.get(key);
  if (!pending) {
    pending = client
      .discovery(
        new URL(settings.issuer),
        settings.clientId,
        undefined,
        auth,
        insecureAllowed(settings.issuer)
          ? { execute: [client.allowInsecureRequests] }
          : undefined,
      )
      .catch((err: unknown) => {
        discoveryCache.delete(key); // retry on the next request
        throw err;
      });
    discoveryCache.set(key, pending);
  }
  return pending;
}

/** Tests point providers at a fresh mock issuer; drop cached metadata. */
export function resetProviderDiscoveryForTests() {
  discoveryCache.clear();
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * Apple's client secret: an ES256 JWT signed with the team's Sign in with
 * Apple key, valid for five minutes. Made fresh for each token request.
 */
export function appleClientSecret(settings: AppleSettings, now = new Date()): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: "ES256", kid: settings.keyId }));
  const payload = base64url(
    JSON.stringify({
      iss: settings.teamId,
      iat,
      exp: iat + 300,
      aud: settings.issuer,
      sub: settings.clientId,
    }),
  );
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), {
    key: createPrivateKey(settings.privateKeyPem),
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${payload}.${base64url(signature)}`;
}

async function configFor(id: OAuthProviderId): Promise<{
  config: client.Configuration;
  settings: ProviderSettings;
} | null> {
  if (id === "google") {
    const settings = googleSettings();
    if (!settings) return null;
    const config = await discover(
      settings,
      client.ClientSecretPost(settings.clientSecret),
    );
    return { config, settings };
  }
  const settings = appleSettings();
  if (!settings) return null;
  const discovered = await discover(settings, client.None());
  // Fresh client secret per use; reuse the discovered server metadata.
  const config = new client.Configuration(
    discovered.serverMetadata(),
    settings.clientId,
    undefined,
    client.ClientSecretPost(appleClientSecret(settings)),
  );
  if (insecureAllowed(settings.issuer)) client.allowInsecureRequests(config);
  return { config, settings };
}

/** One sign-in attempt: what the callback must match. */
type Pending = {
  provider: OAuthProviderId;
  state: string;
  nonce: string;
  codeVerifier?: string;
  returnTo: string;
};

const APPLE_TX_COOKIE = "dbd.apple_tx";
const APPLE_TX_PATH = "/api/auth/apple";
const APPLE_TX_MAX_AGE_MS = 10 * 60 * 1000;

function sessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) throw new Error("SESSION_SECRET must be set.");
  return secret;
}

function signValue(value: string): string {
  const mac = createHmac("sha256", sessionSecret()).update(value).digest("base64url");
  return `${value}.${mac}`;
}

function verifySigned(signed: string): string | null {
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return null;
  const value = signed.slice(0, dot);
  const expected = Buffer.from(signValue(value).slice(dot + 1));
  const actual = Buffer.from(signed.slice(dot + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual)
    ? value
    : null;
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

/** Start sign-in: remember the checks, return the provider's URL. */
export async function beginSignIn(
  id: OAuthProviderId,
  req: Request,
  res: Response,
  redirectUri: string,
  returnTo: string,
): Promise<URL | null> {
  const found = await configFor(id);
  if (!found) return null;
  const pending: Pending = {
    provider: id,
    state: client.randomState(),
    nonce: client.randomNonce(),
    returnTo,
  };
  const params: Record<string, string> = {
    redirect_uri: redirectUri,
    state: pending.state,
    nonce: pending.nonce,
  };
  if (id === "google") {
    pending.codeVerifier = client.randomPKCECodeVerifier();
    Object.assign(params, {
      scope: "openid email profile",
      code_challenge: await client.calculatePKCECodeChallenge(pending.codeVerifier),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    req.session.oauth = pending;
  } else {
    // Apple: name/email scopes require form_post. No PKCE: Apple's web flow
    // authenticates the client with the signed client secret instead.
    Object.assign(params, { scope: "name email", response_mode: "form_post" });
    res.cookie(
      APPLE_TX_COOKIE,
      signValue(base64url(JSON.stringify({ ...pending, at: Date.now() }))),
      {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        path: APPLE_TX_PATH,
        maxAge: APPLE_TX_MAX_AGE_MS,
      },
    );
  }
  return client.buildAuthorizationUrl(found.config, params);
}

/** The pending attempt for this callback (and forget it: one use only). */
function takePending(id: OAuthProviderId, req: Request, res: Response): Pending | null {
  if (id === "google") {
    const pending = req.session.oauth;
    delete req.session.oauth;
    return pending?.provider === "google" ? pending : null;
  }
  const raw = readCookie(req, APPLE_TX_COOKIE);
  res.clearCookie(APPLE_TX_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: APPLE_TX_PATH,
  });
  const value = raw ? verifySigned(raw) : null;
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString()) as Pending & {
      at: number;
    };
    if (parsed.provider !== "apple" || Date.now() - parsed.at > APPLE_TX_MAX_AGE_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export type SignedInProfile = {
  userId: string;
  email: string | null;
  displayName: string;
  profileImageUrl: string | null;
  returnTo: string;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Apple sends the name once, on first sign-in, as a JSON `user` form field. */
function appleName(body: unknown): string {
  const raw = (body as Record<string, unknown> | undefined)?.["user"];
  if (typeof raw !== "string") return "";
  try {
    const name = (JSON.parse(raw) as { name?: { firstName?: unknown; lastName?: unknown } }).name;
    return [str(name?.firstName), str(name?.lastName)].filter(Boolean).join(" ");
  } catch {
    return "";
  }
}

/**
 * Finish sign-in: check state, exchange the code, verify the ID token
 * (issuer, audience, signature, expiry, nonce). Throws on any mismatch.
 */
export async function completeSignIn(
  id: OAuthProviderId,
  req: Request,
  res: Response,
  callbackUrl: URL,
): Promise<SignedInProfile> {
  const pending = takePending(id, req, res);
  if (!pending) throw new Error("No matching sign-in attempt (expired or reused).");
  const found = await configFor(id);
  if (!found) throw new Error(`${id} sign-in is not configured.`);

  const current =
    id === "apple"
      ? new globalThis.Request(callbackUrl, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(req.body as Record<string, string>).toString(),
        })
      : callbackUrl;
  const tokens = await client.authorizationCodeGrant(found.config, current, {
    expectedState: pending.state,
    expectedNonce: pending.nonce,
    idTokenExpected: true,
    ...(pending.codeVerifier ? { pkceCodeVerifier: pending.codeVerifier } : {}),
  });
  const claims = tokens.claims();
  if (!claims?.sub) throw new Error("ID token has no subject");

  return {
    userId: `${id}:${claims.sub}`,
    // Informational only; never used to find or link accounts.
    email: str(claims["email"]),
    displayName:
      id === "google" ? (str(claims["name"]) ?? "") : appleName(req.body),
    profileImageUrl: id === "google" ? str(claims["picture"]) : null,
    returnTo: pending.returnTo,
  };
}
