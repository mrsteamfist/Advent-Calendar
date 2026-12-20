/**
 * Owner-only calendar management. Every query is scoped to the signed-in
 * owner and excludes soft-deleted rows; another user's calendar is a 404.
 */
import { Router, type IRouter, type Response } from "express";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import {
  CreateCalendarBody,
  CreateCalendarResponse,
  GenerateCalendarResponse,
  GetCalendarDayImageParams,
  PreviewCalendarResponse,
  GetCalendarParams,
  GetCalendarResponse,
  ListCalendarsResponse,
  PublishCalendarBody,
  PublishCalendarResponse,
  UpdateCalendarBody,
  UpdateCalendarResponse,
} from "@workspace/api-zod";
import {
  calendarDaysTable,
  calendarsTable,
  dayImagesTable,
  db,
} from "@workspace/db";
import {
  checkCalendarAllowance,
  hasPaidCalendar,
  lastCountedCreationAt,
  lockAllowance,
  spendCalendarAllowance,
} from "../lib/allowance.ts";
import { requireAuth } from "../lib/clerkAuth";
import {
  ensureCalendarGeneration,
  startCalendarGeneration,
} from "../lib/calendarGeneration";
import { typeIsImageFirst } from "../lib/dayContent.ts";
import {
  buildDayImagePrompt,
  flattenGeneratedDayForModeration,
  generateCalendarDayContent,
  generateDayImage,
  GenerationError,
  type GeneratedImage,
} from "../lib/generator";
import { loadCurrentDayImage, storeDayImage } from "../lib/dayImages";
import { parseOrReject, sendError } from "../lib/http";
import { logger } from "../lib/logger";
import { moderateText, ModerationUnavailableError } from "../lib/moderation.ts";
import {
  checkCreateEligibility,
  DEFAULT_DAY_COUNT,
  dayNumbers,
  isValidTimeZone,
  newShareToken,
} from "../lib/rules.ts";
import {
  dayHasContent,
  canReplaceDay1,
  toDetail,
  toSummary,
} from "../lib/serialize";

const router: IRouter = Router();
router.use("/calendars", requireAuth);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function ownedCalendar(id: string, ownerId: string) {
  return and(
    eq(calendarsTable.id, id),
    eq(calendarsTable.ownerId, ownerId),
    isNull(calendarsTable.deletedAt),
  );
}

async function loadDetail(tx: Tx | typeof db, id: string, ownerId: string) {
  const [calendar] = await tx
    .select()
    .from(calendarsTable)
    .where(ownedCalendar(id, ownerId));
  if (!calendar) return null;
  ensureCalendarGeneration(calendar);
  const days = await tx
    .select()
    .from(calendarDaysTable)
    .where(eq(calendarDaysTable.calendarId, id));
  return toDetail(calendar, days, new Date());
}

async function enforceModeration(
  res: Response,
  parts: Array<string | null | undefined>,
): Promise<boolean> {
  try {
    const verdict = await moderateText(parts);
    if (!verdict.allowed) {
      sendError(res, 422, verdict.code, verdict.message);
      return false;
    }
    return true;
  } catch (error) {
    logger.error({ err: error }, "content moderation failed");
    const message =
      error instanceof ModerationUnavailableError
        ? error.message
        : "Content safety check is temporarily unavailable. Please try again in a moment.";
    sendError(res, 503, "moderation_unavailable", message);
    return false;
  }
}

const FREE_CALENDAR_RULE =
  "You can create one free calendar every 25 days, whether you choose 12 or 24 days.";

const PUBLISHED_MESSAGE =
  "Published calendars can't be changed. Create a new calendar instead.";

/** 403 for the free allowance, with the date the next calendar is allowed. */
function sendIntervalBlocked(res: Response, nextEligibleAt: Date) {
  // The website shows this date in the viewer's own locale and time zone.
  const when = nextEligibleAt.toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  });
  sendError(
    res,
    403,
    "generation_interval",
    `${FREE_CALENDAR_RULE} Your next free calendar can be created from ${when} UTC. Your existing calendars are still available.`,
    { nextEligibleAt },
  );
}

function sendBusy(res: Response, status: "previewing" | "generating") {
  sendError(
    res,
    409,
    "generation_in_progress",
    status === "previewing"
      ? "Your Day 1 preview is still being written. Try again when it is ready."
      : "Your calendar is still being written. Try again when it is finished.",
  );
}

/** Remove a day's stored image (the day's image_key is cleared separately). */
async function deleteDayImage(tx: Tx, calendarId: string, dayNumber: number) {
  await tx
    .delete(dayImagesTable)
    .where(
      and(
        eq(dayImagesTable.calendarId, calendarId),
        eq(dayImagesTable.dayNumber, dayNumber),
      ),
    );
}

router.get("/calendars", async (req, res) => {
  const rows = await db
    .select()
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.ownerId, req.dbUser!.id),
        isNull(calendarsTable.deletedAt),
      ),
    )
    .orderBy(desc(calendarsTable.createdAt));
  const now = new Date();
  rows.forEach(ensureCalendarGeneration);
  res.json(ListCalendarsResponse.parse(rows.map((c) => toSummary(c, now))));
});

router.post("/calendars", async (req, res) => {
  const body = parseOrReject(res, CreateCalendarBody, req.body);
  if (!body) return;
  const user = req.dbUser!;

  const allowed = await enforceModeration(res, [
    body.title,
    body.goal,
    body.typeDetail,
    body.theme.name,
  ]);
  if (!allowed) return;

  // Creating the draft doesn't count against the free allowance; keeping its
  // preview does (see lib/allowance.ts). A blocked account can't start one.
  const result = await db.transaction(async (tx) => {
    await lockAllowance(tx, user.id);

    const [{ active }] = await tx
      .select({ active: count() })
      .from(calendarsTable)
      .where(
        and(
          eq(calendarsTable.ownerId, user.id),
          isNull(calendarsTable.deletedAt),
        ),
      );
    const now = new Date();
    const eligibility = checkCreateEligibility({
      plan: user.plan,
      activeOwnedCount: Number(active),
      lastGenerationAt: await lastCountedCreationAt(tx, user.id),
      now,
    });
    // A paid extra calendar, if one is ready, stands in for the free one.
    if (
      !eligibility.ok &&
      !(
        eligibility.reason === "generation_interval" &&
        (await hasPaidCalendar(tx, user.id, now))
      )
    ) {
      return { kind: "blocked", eligibility } as const;
    }

    const [calendar] = await tx
      .insert(calendarsTable)
      .values({
        ownerId: user.id,
        title: body.title,
        goal: body.goal,
        type: body.type,
        typeDetail: body.typeDetail ?? null,
        artMode: body.type === "art" ? (body.artMode ?? "image") : null,
        dailyMinutes: body.dailyMinutes ?? null,
        progressiveDifficulty: body.progressiveDifficulty ?? false,
        theme: body.theme,
        dayCount: body.dayCount ?? DEFAULT_DAY_COUNT,
        // Day 1 is written first as a preview; the rest waits for approval.
        generationStatus: "previewing",
        generationHeartbeatAt: new Date(),
      })
      .returning();
    await tx.insert(calendarDaysTable).values(
      dayNumbers(calendar.dayCount).map((dayNumber) => ({
        calendarId: calendar.id,
        dayNumber,
      })),
    );
    return {
      kind: "created",
      detail: await loadDetail(tx, calendar.id, user.id),
    } as const;
  });

  if (result.kind === "blocked") {
    const e = result.eligibility;
    if (e.reason === "generation_interval" && e.nextEligibleAt) {
      sendIntervalBlocked(res, e.nextEligibleAt);
    } else {
      // Not reachable with ACTIVE_PLAN_LIMITS (no cap on kept calendars).
      sendError(
        res,
        403,
        e.reason,
        "You can't create another calendar right now. Your existing calendars are still available.",
      );
    }
    return;
  }
  // Write the Day 1 preview in the background; the page polls for progress.
  if (result.detail) startCalendarGeneration(result.detail.id);
  res.status(201).json(CreateCalendarResponse.parse(result.detail));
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

/** Replace Day 1 with a new preview (text and image), in the background. */
router.post("/calendars/:calendarId/preview", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const user = req.dbUser!;
  const ownerId = user.id;

  const outcome = await db.transaction(async (tx) => {
    await lockAllowance(tx, ownerId);
    const [calendar] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedCalendar(params.calendarId, ownerId))
      .for("update");
    if (!calendar) return "not_found" as const;
    if (calendar.status !== "draft") return "published" as const;
    if (
      calendar.generationStatus === "previewing" ||
      calendar.generationStatus === "generating"
    ) {
      return { busy: calendar.generationStatus } as const;
    }
    const days = await tx
      .select()
      .from(calendarDaysTable)
      .where(eq(calendarDaysTable.calendarId, calendar.id));
    if (!canReplaceDay1(calendar.generationStatus, days)) {
      return "past_preview" as const;
    }
    // A new preview of a calendar that isn't counted yet needs the allowance
    // to be available (so a blocked account can't keep making previews).
    const allowance = await checkCalendarAllowance(
      tx,
      user,
      calendar.id,
      new Date(),
    );
    if (!allowance.ok) return allowance;

    await tx
      .update(calendarDaysTable)
      .set({ title: null, body: null, content: {}, imageKey: null })
      .where(
        and(
          eq(calendarDaysTable.calendarId, calendar.id),
          eq(calendarDaysTable.dayNumber, 1),
        ),
      );
    await deleteDayImage(tx, calendar.id, 1);
    await tx
      .update(calendarsTable)
      .set({
        generationStatus: "previewing",
        generationError: null,
        generationHeartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(calendarsTable.id, calendar.id));
    return loadDetail(tx, calendar.id, ownerId);
  });

  if (outcome === "not_found" || outcome === null) {
    sendError(res, 404, "not_found", "Calendar not found.");
  } else if (outcome === "published") {
    sendError(res, 409, "calendar_published", PUBLISHED_MESSAGE);
  } else if (outcome === "past_preview") {
    sendError(
      res,
      409,
      "preview_not_available",
      "Day 1 was already kept, so it can't be replaced. Saved days stay as they are.",
    );
  } else if ("nextEligibleAt" in outcome) {
    sendIntervalBlocked(res, outcome.nextEligibleAt);
  } else if ("busy" in outcome) {
    sendBusy(res, outcome.busy);
  } else {
    startCalendarGeneration(outcome.id);
    res.status(202).json(PreviewCalendarResponse.parse(outcome));
  }
});

/**
 * Accept the preview and write every remaining empty day in the background
 * (also the retry after a failed run). Day 1 is kept as previewed.
 */
router.post("/calendars/:calendarId/generate", async (req, res) => {
  const params = parseOrReject(res, GetCalendarParams, req.params);
  if (!params) return;
  const user = req.dbUser!;
  const ownerId = user.id;

  const outcome = await db.transaction(async (tx) => {
    await lockAllowance(tx, ownerId);
    const [calendar] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedCalendar(params.calendarId, ownerId))
      .for("update");
    if (!calendar) return "not_found" as const;
    if (calendar.status !== "draft") return "published" as const;
    if (calendar.generationStatus === "previewing") {
      return { busy: "previewing" } as const;
    }
    if (calendar.generationStatus !== "generating") {
      // Keeping the preview is what counts the calendar, once; a retry of an
      // already-counted calendar is free.
      const allowance = await spendCalendarAllowance(
        tx,
        user,
        calendar.id,
        new Date(),
      );
      if (!allowance.ok) return allowance;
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
    return loadDetail(tx, calendar.id, ownerId);
  });

  if (outcome === "not_found" || outcome === null) {
    sendError(res, 404, "not_found", "Calendar not found.");
  } else if (outcome === "published") {
    sendError(res, 409, "calendar_published", PUBLISHED_MESSAGE);
  } else if ("nextEligibleAt" in outcome) {
    sendIntervalBlocked(res, outcome.nextEligibleAt);
  } else if ("busy" in outcome) {
    sendBusy(res, outcome.busy);
  } else {
    startCalendarGeneration(outcome.id);
    res.status(202).json(GenerateCalendarResponse.parse(outcome));
  }
});

/** The day's generated image. Owner only (router-level requireAuth). */
router.get("/calendars/:calendarId/days/:dayNumber/image", async (req, res) => {
  const params = parseOrReject(res, GetCalendarDayImageParams, req.params);
  if (!params) return;
  const [calendar] = await db
    .select({ id: calendarsTable.id })
    .from(calendarsTable)
    .where(ownedCalendar(params.calendarId, req.dbUser!.id));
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
  // Soft delete and revoke the link in one statement. Day content is purged
  // later by a cleanup job (see docs/implementation-plan.md §4.5).
  const deleted = await db
    .update(calendarsTable)
    .set({ deletedAt: new Date(), shareToken: null, updatedAt: new Date() })
    .where(ownedCalendar(params.calendarId, req.dbUser!.id))
    .returning({ id: calendarsTable.id });
  if (!deleted.length) {
    sendError(res, 404, "not_found", "Calendar not found.");
    return;
  }
  res.status(204).end();
});

export default router;
