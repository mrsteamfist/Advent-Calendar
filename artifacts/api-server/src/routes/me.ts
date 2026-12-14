import { Router, type IRouter } from "express";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { GetMeResponse } from "@workspace/api-zod";
import { calendarsTable, db, generationEventsTable } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import {
  checkCreateEligibility,
  nextEligibleGenerationAt,
} from "../lib/rules.ts";

const router: IRouter = Router();

router.get("/me", requireAuth, async (req, res) => {
  const user = req.user!;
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
      displayName: user.displayName,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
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
