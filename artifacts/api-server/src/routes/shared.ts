import { Router, type IRouter } from "express";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  GetSharedCalendarParams,
  GetSharedCalendarResponse,
  GetSharedDayImageParams,
} from "@workspace/api-zod";
import { calendarDaysTable, calendarsTable, db } from "@workspace/db";
import { loadCurrentDayImage } from "../lib/dayImages";
import { parseOrReject, sendError } from "../lib/http";
import { unlockedDayCount } from "../lib/rules.ts";
import { sponsorFromEnv } from "../lib/sponsor.ts";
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
    GetSharedCalendarResponse.parse({
      ...toShared({ ...calendar, startDate: calendar.startDate }, days, new Date()),
      // Null unless the sponsor slot is turned on (off by default).
      sponsor: sponsorFromEnv(),
    }),
  );
});

/** An open day's image. Locked days 404, exactly like their content. */
router.get("/shared/:shareToken/days/:dayNumber/image", async (req, res) => {
  const params = parseOrReject(res, GetSharedDayImageParams, req.params);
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
  const open =
    calendar &&
    params.dayNumber <=
      unlockedDayCount(
        calendar.startDate,
        calendar.timeZone,
        new Date(),
        calendar.dayCount,
      );
  const image = open
    ? await loadCurrentDayImage(calendar.id, params.dayNumber)
    : null;
  if (!image) {
    sendError(res, 404, "not_found", "Image not found.");
    return;
  }
  res.set("Cache-Control", "no-store");
  res.type(image.mimeType).send(Buffer.from(image.dataBase64, "base64"));
});

export default router;
