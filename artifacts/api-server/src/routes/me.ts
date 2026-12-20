import { Router, type IRouter } from "express";
import { GetMeResponse } from "@workspace/api-zod";
import { freeCalendarStatus, hasPaidCalendar } from "../lib/allowance.ts";
import { db } from "@workspace/db";
import { requireAuth } from "../lib/clerkAuth";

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
  // A new calendar can start if its approval could be paid for: the free
  // calendar first, else (billing on) a paid extra calendar.
  const free = await freeCalendarStatus(db, user, now);
  const canCreate =
    free.available || (await hasPaidCalendar(db, user.id, now));
  const blockedReason = free.available
    ? null
    : free.reason === "pending"
      ? "free_calendar_pending"
      : "generation_interval";

  res.json(
    GetMeResponse.parse({
      id: user.id,
      displayName,
      email: typeof claims?.email === "string" ? claims.email : null,
      profileImageUrl: null,
      plan: user.plan,
      canCreateCalendar: canCreate,
      createBlockedReason: canCreate ? null : blockedReason,
      nextEligibleGenerationAt:
        !free.available && free.reason === "interval" ? free.nextEligibleAt : null,
    }),
  );
});

export default router;
