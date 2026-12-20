/**
 * Owner-only management of committed calendars (lib/committed.ts). Every
 * query is scoped to the signed-in owner, excludes soft-deleted rows and
 * never matches an unapproved Day 1 preview; another user's calendar is a
 * 404. New calendars start at POST /previews and become calendars when their
 * Day 1 is approved (routes/previews.ts). Nothing here can replace Day 1,
 * restart a calendar or charge the allowance.
 */
import { Router, type IRouter } from "express";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  GenerateCalendarResponse,
  GetCalendarDayImageParams,
  GetCalendarParams,
  GetCalendarResponse,
  ListCalendarsResponse,
  PublishCalendarBody,
  PublishCalendarResponse,
  UpdateCalendarBody,
  UpdateCalendarResponse,
} from "@workspace/api-zod";
import { calendarDaysTable, calendarsTable, db } from "@workspace/db";
import { finalizeFreeUsage, lockAllowance } from "../lib/allowance.ts";
import { requireAuth } from "../lib/clerkAuth";
import {
  ensureCalendarGeneration,
  startCalendarGeneration,
} from "../lib/calendarGeneration";
import { committedSql, livePreviewSql } from "../lib/committed.ts";
import { typeIsImageFirst } from "../lib/dayContent.ts";
import { loadCurrentDayImage } from "../lib/dayImages";
import { parseOrReject, sendError } from "../lib/http";
import { dayNumbers, isValidTimeZone, newShareToken } from "../lib/rules.ts";
import { dayHasContent, toSummary } from "../lib/serialize";
import {
  enforceModeration,
  loadDetailWhere,
  ownedCalendar,
  ownedRow,
  type Tx,
} from "./calendarShared";

const router: IRouter = Router();
router.use("/calendars", requireAuth);

function loadDetail(tx: Tx | typeof db, id: string, ownerId: string) {
  return loadDetailWhere(tx, ownedCalendar(id, ownerId));
}

const PUBLISHED_MESSAGE =
  "Published calendars can't be changed. Create a new calendar instead.";

router.get("/calendars", async (req, res) => {
  const rows = await db
    .select()
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.ownerId, req.dbUser!.id),
        isNull(calendarsTable.deletedAt),
        committedSql(),
      ),
    )
    .orderBy(desc(calendarsTable.createdAt));
  const now = new Date();
  rows.forEach(ensureCalendarGeneration);
  res.json(ListCalendarsResponse.parse(rows.map((c) => toSummary(c, now))));
});

router.get("/calendars/:calendarId", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const detail = await loadDetail(db, params.calendarId, req.dbUser!.id);
  if (!detail) {
    sendError(res, 404, "not_found", "Calendar not found.");
    return;
  }
  res.json(GetCalendarResponse.parse(detail));
});

router.patch("/calendars/:calendarId", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const body = parseOrReject(res, UpdateCalendarBody, req.body);
  if (!body) return;
  const ownerId = req.dbUser!.id;

  const textParts: Array<string | null | undefined> = [
    body.title,
    body.goal,
    body.typeDetail,
    body.theme?.name,
    ...(body.days ?? []).flatMap((day) => [day.title, day.body]),
  ];
  const allowed = await enforceModeration(res, textParts);
  if (!allowed) return;

  const outcome = await db.transaction(async (tx) => {
    // Lock the row so a concurrent publish can't interleave with this edit.
    const [calendar] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedCalendar(params.calendarId, ownerId))
      .for("update");
    if (!calendar) return "not_found" as const;
    if (calendar.status !== "draft") return "published" as const;
    // What the calendar was made from is fixed once Day 1 is approved, so
    // its remaining days can't be steered somewhere else.
    const fixed = (
      ["goal", "typeDetail", "artMode", "dailyMinutes", "progressiveDifficulty"] as const
    ).filter((key) => body[key] !== undefined);
    if (fixed.length) return { problem: "fixed", fields: fixed } as const;
    const beyond = (body.days ?? []).find(
      (day) => day.dayNumber > calendar.dayCount,
    );
    if (beyond) {
      return { beyond: beyond.dayNumber, dayCount: calendar.dayCount } as const;
    }
    // Saved days are never replaced: `days` can only fill days that are
    // still empty (manual recovery of missing text).
    if (body.days?.length) {
      const saved = await tx
        .select()
        .from(calendarDaysTable)
        .where(eq(calendarDaysTable.calendarId, calendar.id));
      const written = body.days
        .map((day) => day.dayNumber)
        .filter((n) => {
          const existing = saved.find((d) => d.dayNumber === n);
          return existing && dayHasContent(existing);
        });
      if (written.length) return { problem: "written", days: written } as const;
    }

    const { days, ...fields } = body;
    await tx
      .update(calendarsTable)
      .set({
        ...fields,
        ...(fields.artMode !== undefined && calendar.type !== "art"
          ? { artMode: null }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(calendarsTable.id, calendar.id));

    for (const day of days ?? []) {
      await tx
        .update(calendarDaysTable)
        .set({
          ...(day.title !== undefined ? { title: day.title } : {}),
          ...(day.body !== undefined ? { body: day.body } : {}),
          ...(day.content !== undefined ? { content: day.content } : {}),
        })
        .where(
          and(
            eq(calendarDaysTable.calendarId, calendar.id),
            eq(calendarDaysTable.dayNumber, day.dayNumber),
          ),
        );
    }
    return loadDetail(tx, calendar.id, ownerId);
  });

  if (outcome === "not_found" || outcome === null) {
    sendError(res, 404, "not_found", "Calendar not found.");
  } else if (outcome === "published") {
    sendError(
      res,
      409,
      "calendar_published",
      "Published calendars can't be changed. Create a new calendar instead.",
    );
  } else if ("problem" in outcome && outcome.problem === "fixed") {
    sendError(
      res,
      409,
      "calendar_approved",
      `Day 1 is approved, so what this calendar is made from can’t change (${outcome.fields.join(", ")}). You can still rename it or change its theme.`,
    );
  } else if ("problem" in outcome && outcome.problem === "written") {
    sendError(
      res,
      409,
      "day_already_written",
      `Saved days can't be replaced. Already written: ${outcome.days.join(", ")}.`,
    );
  } else if ("beyond" in outcome) {
    sendError(
      res,
      400,
      "validation_error",
      `days: this calendar has ${outcome.dayCount} days, so Day ${outcome.beyond} can't be edited.`,
    );
  } else {
    res.json(UpdateCalendarResponse.parse(outcome));
  }
});

/**
 * Finish an approved calendar: write the days that are still empty (and,
 * for Art and Build, missing pictures) after a failed or interrupted run.
 * Recovery only. It never charges (the calendar was paid for when Day 1
 * was approved), never replaces a written day or picture (the runner only
 * fills empty ones) and can't restart the calendar.
 */
router.post("/calendars/:calendarId/generate", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const ownerId = req.dbUser!.id;

  const outcome = await db.transaction(async (tx) => {
    const [calendar] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedCalendar(params.calendarId, ownerId))
      .for("update");
    if (!calendar) return "not_found" as const;
    if (calendar.status !== "draft") return "published" as const;
    if (calendar.generationStatus === "complete" || calendar.generationStatus === "failed") {
      await tx
        .update(calendarsTable)
        .set({
          generationStatus: "generating",
          generationError: null,
          generationHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(calendarsTable.id, calendar.id));
    }
    // "generating" is already running (or resumes when stale): no-op.
    return loadDetail(tx, calendar.id, ownerId);
  });

  if (outcome === "not_found" || outcome === null) {
    sendError(res, 404, "not_found", "Calendar not found.");
  } else if (outcome === "published") {
    sendError(res, 409, "calendar_published", PUBLISHED_MESSAGE);
  } else {
    startCalendarGeneration(outcome.id);
    res.status(202).json(GenerateCalendarResponse.parse(outcome));
  }
});

/** The day's generated image. Owner only (router-level requireAuth). */
router.get("/calendars/:calendarId/days/:dayNumber/image", async (req, res) => {
  const params = parseOrReject(res, GetCalendarDayImageParams, req.params);
  if (!params) return;
  // A calendar's pictures, or the Day 1 picture of a live preview.
  const [calendar] = await db
    .select({ id: calendarsTable.id })
    .from(calendarsTable)
    .where(
      and(
        ownedRow(params.calendarId, req.dbUser!.id),
        sql`(${committedSql()} or ${livePreviewSql(new Date())})`,
      ),
    );
  const image = calendar
    ? await loadCurrentDayImage(calendar.id, params.dayNumber)
    : null;
  if (!image) {
    sendError(res, 404, "not_found", "Image not found.");
    return;
  }
  res.set("Cache-Control", "private, max-age=3600");
  res.type(image.mimeType).send(Buffer.from(image.dataBase64, "base64"));
});

router.post("/calendars/:calendarId/publish", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const body = parseOrReject(res, PublishCalendarBody, req.body);
  if (!body) return;
  if (!isValidTimeZone(body.timeZone)) {
    sendError(
      res,
      400,
      "validation_error",
      "timeZone: not a valid IANA time zone",
    );
    return;
  }
  const parsedStart = new Date(`${body.startDate}T00:00:00Z`);
  if (
    Number.isNaN(parsedStart.getTime()) ||
    parsedStart.toISOString().slice(0, 10) !== body.startDate
  ) {
    sendError(
      res,
      400,
      "validation_error",
      "startDate: not a real calendar date",
    );
    return;
  }
  const ownerId = req.dbUser!.id;

  const outcome = await db.transaction(async (tx) => {
    const [calendar] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedCalendar(params.calendarId, ownerId))
      .for("update");
    if (!calendar) return "not_found" as const;
    if (calendar.status !== "draft") return "published" as const;

    const days = await tx
      .select()
      .from(calendarDaysTable)
      .where(eq(calendarDaysTable.calendarId, calendar.id));
    const empty = dayNumbers(calendar.dayCount).filter((n) => {
      const d = days.find((x) => x.dayNumber === n);
      return !d || !dayHasContent(d);
    });
    if (empty.length) return { problem: "incomplete_days", days: empty } as const;
    if (typeIsImageFirst(calendar.type)) {
      const missingImages = dayNumbers(calendar.dayCount).filter(
        (n) => !days.find((x) => x.dayNumber === n)?.imageKey,
      );
      if (missingImages.length) {
        return { problem: "missing_images", days: missingImages } as const;
      }
    }

    await tx
      .update(calendarsTable)
      .set({
        status: "published",
        startDate: body.startDate,
        timeZone: body.timeZone,
        shareToken: newShareToken(),
        publishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(calendarsTable.id, calendar.id));
    return loadDetail(tx, calendar.id, ownerId);
  });

  if (outcome === "not_found" || outcome === null) {
    sendError(res, 404, "not_found", "Calendar not found.");
  } else if (outcome === "published") {
    sendError(
      res,
      409,
      "calendar_published",
      "This calendar is already published.",
    );
  } else if ("problem" in outcome && outcome.problem === "incomplete_days") {
    sendError(
      res,
      400,
      "incomplete_days",
      `Every day needs content before publishing. Empty days: ${outcome.days.join(", ")}.`,
    );
  } else if ("problem" in outcome) {
    sendError(
      res,
      400,
      "missing_images",
      `Every day needs its picture before publishing. Missing pictures: ${outcome.days.join(", ")}. Select “Finish the calendar” to make them.`,
    );
  } else {
    res.json(PublishCalendarResponse.parse(outcome));
  }
});

router.delete("/calendars/:calendarId", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const ownerId = req.dbUser!.id;
  // Soft delete and revoke the link. Day content is purged later by a
  // cleanup job (see docs/implementation-plan.md §4.5). The free calendar
  // stays used: its usage record is never cleared, and if it never
  // finished, its reset date (one month after Day 1 approval) is stored now,
  // because it can no longer finish. A spent paid calendar is not refunded.
  const deleted = await db.transaction(async (tx) => {
    await lockAllowance(tx, ownerId);
    const now = new Date();
    const rows = await tx
      .update(calendarsTable)
      .set({ deletedAt: now, shareToken: null, updatedAt: now })
      .where(ownedCalendar(params.calendarId, ownerId))
      .returning({ id: calendarsTable.id });
    if (rows.length) await finalizeFreeUsage(tx, rows[0].id, now, "deleted_unfinished");
    return rows.length > 0;
  });
  if (!deleted) {
    sendError(res, 404, "not_found", "Calendar not found.");
    return;
  }
  res.status(204).end();
});

export default router;
