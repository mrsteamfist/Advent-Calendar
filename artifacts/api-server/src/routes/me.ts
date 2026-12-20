import { Router, type IRouter } from "express";
import { and, count, eq, isNull } from "drizzle-orm";
import { GetMeResponse } from "@workspace/api-zod";
import { calendarsTable, db } from "@workspace/db";
import { hasPaidCalendar, lastCountedCreationAt } from "../lib/allowance.ts";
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
  const [{ active }] = await db
    .select({ active: count() })
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.ownerId, user.id),
        isNull(calendarsTable.deletedAt),
      ),
    );

  const lastGenerationAt = await lastCountedCreationAt(db, user.id);
  const eligibility = checkCreateEligibility({
    plan: user.plan,
    activeOwnedCount: Number(active),
    lastGenerationAt,
    now,
  });
  // A paid extra calendar, if one is ready, stands in for the free one.
  const canCreate =
    eligibility.ok ||
    (eligibility.reason === "generation_interval" &&
      (await hasPaidCalendar(db, user.id, now)));

  res.json(
    GetMeResponse.parse({
      id: user.id,
      displayName,
      email: typeof claims?.email === "string" ? claims.email : null,
      profileImageUrl: null,
      plan: user.plan,
      canCreateCalendar: canCreate,
      createBlockedReason: eligibility.ok
        ? null
        : canCreate
          ? null
          : eligibility.reason,
      nextEligibleGenerationAt: nextEligibleGenerationAt({
        plan: user.plan,
        lastGenerationAt,
        now,
      }),
    }),
  );
});

export default router;
