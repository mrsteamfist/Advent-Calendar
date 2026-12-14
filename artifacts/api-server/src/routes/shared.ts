import { Router, type IRouter } from "express";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  GetSharedCalendarParams,
  GetSharedCalendarResponse,
} from "@workspace/api-zod";
import { calendarDaysTable, calendarsTable, db } from "@workspace/db";
import { parseOrReject, sendError } from "../lib/http";
import { toShared } from "../lib/serialize";

const router: IRouter = Router();

/** Public: no session required. The share token is the only credential. */
router.get("/shared/:shareToken", async (req, res) => {
  const params = parseOrReject(res, GetSharedCalendarParams, req.params);
  if (!params) return;

  const [calendar] = await db
    .select()
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.shareToken, params.shareToken),
        eq(calendarsTable.status, "published"),
        isNull(calendarsTable.deletedAt),
        isNotNull(calendarsTable.startDate),
      ),
    );
  if (!calendar || !calendar.startDate) {
    sendError(
      res,
      404,
      "not_found",
      "This calendar link is invalid or was deleted.",
    );
    return;
  }
  const days = await db
    .select()
    .from(calendarDaysTable)
    .where(eq(calendarDaysTable.calendarId, calendar.id));

  res.set("Cache-Control", "no-store");
  res.json(
    GetSharedCalendarResponse.parse(
      toShared(
        { ...calendar, startDate: calendar.startDate },
        days,
        new Date(),
      ),
    ),
  );
});

export default router;
