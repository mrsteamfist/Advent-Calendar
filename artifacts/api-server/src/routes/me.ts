import { Router, type IRouter } from "express";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { GetMeResponse } from "@workspace/api-zod";
import { calendarsTable, db, generationEventsTable } from "@workspace/db";
import { requireAuth } from "../lib/clerkAuth";
import {
  checkCreateEligibility,
  nextEligibleGenerationAt,
} from "../lib/rules.ts";

const router: IRouter = Router();

router.get("/me", requireAuth, async (req, res) => {
  const user = req.dbUser!;
  const claims = req.clerkSessionClaims;
  const firstName =
    typeof claims?.firstName === "string" ? claims.firstName : "";
  const lastName =
    typeof claims?.lastName === "string" ? claims.lastName : "";
  const displayName = `${firstName} ${lastName}`.trim();
  const now = new Date();
  const [last] = await db
    .select({ createdAt: generationEventsTable.createdAt })
    .from(generationEventsTable)
    .where(eq(generationEventsTable.userId, user.id))
    .orderBy(desc(generationEventsTable.createdAt))
    .limit(1);
  const [{ active }] = await db
    .select({ active: count() })
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.ownerId, user.id),
        isNull(calendarsTable.deletedAt),
      ),
    );

  const lastGenerationAt = last?.createdAt ?? null;
  const eligibility = checkCreateEligibility({
    plan: user.plan,
    activeOwnedCount: Number(active),
    lastGenerationAt,
    now,
  });

  res.json(
    GetMeResponse.parse({
      id: user.id,
      displayName,
      email: typeof claims?.email === "string" ? claims.email : null,
      profileImageUrl: null,
      plan: user.plan,
      canCreateCalendar: eligibility.ok,
      createBlockedReason: eligibility.ok ? null : eligibility.reason,
      nextEligibleGenerationAt: nextEligibleGenerationAt({
        plan: user.plan,
        lastGenerationAt,
        now,
      }),
    }),
  );
});

export default router;
