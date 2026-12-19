import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "@workspace/db";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

declare module "express-session" {
  interface SessionData {
    userId?: string;
    /** How this session signed in. Missing on older (Replit) sessions. */
    authProvider?: "replit" | "google" | "apple";
    oidc?: { codeVerifier: string; state: string; returnTo: string };
    /** Pending Google sign-in (Apple's lives in a signed cookie instead). */
    oauth?: {
      provider: "google" | "apple";
      state: string;
      nonce: string;
      codeVerifier?: string;
      returnTo: string;
    };
  }
}

export function sessionMiddleware() {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) {
    throw new Error("SESSION_SECRET must be set (add it in Replit Secrets).");
  }
  const PgStore = connectPgSimple(session);
  return session({
    name: "dbd.sid",
    secret,
    // Table is defined in lib/db/src/schema/sessions.ts and created by db push.
    store: new PgStore({
      pool,
      tableName: "sessions",
      createTableIfMissing: false,
    }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      // "auto" = secure when the request arrived over HTTPS (needs trust proxy).
      secure: "auto",
      sameSite: "lax",
      maxAge: SESSION_TTL_MS,
    },
  });
}
