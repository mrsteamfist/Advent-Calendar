import { getAuth } from "@clerk/express";
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type User } from "@workspace/db";
import { sendError } from "./http";

type ClerkSessionClaims = {
  userId?: unknown;
  email?: unknown;
  firstName?: unknown;
  lastName?: unknown;
};

declare global {
  namespace Express {
    interface Request {
      dbUser?: User;
      clerkSessionClaims?: ClerkSessionClaims | null;
    }
  }
}

/** Require a valid Clerk session and resolve its local app-user record. */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  // The API integration tests exercise all protected routes without Clerk
  // credentials. This header is accepted only in the test runtime.
  const testUserId =
    process.env.NODE_ENV === "test" ? req.get("x-test-user-id") : undefined;
  const auth = process.env.NODE_ENV === "test" ? null : getAuth(req);
  const sessionClaims = testUserId
    ? {
        userId: testUserId,
        email: `${testUserId}@example.com`,
        firstName: "Test",
        lastName: "User",
      }
    : (auth?.sessionClaims as ClerkSessionClaims | null);
  const userId =
    typeof sessionClaims?.userId === "string" && sessionClaims.userId
      ? sessionClaims.userId
      : auth?.userId;

  if (!userId) {
    sendError(res, 401, "unauthorized", "Sign in required.");
    return;
  }

  let [dbUser] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!dbUser) {
    const [inserted] = await db
      .insert(usersTable)
      .values({ id: userId })
      .onConflictDoNothing()
      .returning();
    dbUser = inserted;
  }

  if (!dbUser) {
    [dbUser] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
  }

  if (!dbUser) {
    sendError(res, 500, "internal_error", "Account could not be loaded.");
    return;
  }

  req.dbUser = dbUser;
  req.clerkSessionClaims = sessionClaims;
  next();
}
