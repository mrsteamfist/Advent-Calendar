/**
 * Helpers shared by the calendar routes (committed calendars) and the
 * preview routes (uncommitted Day 1 previews). See lib/committed.ts.
 */
import type { Response } from "express";
import { and, eq, isNull, type SQL } from "drizzle-orm";
import { calendarDaysTable, calendarsTable, dayImagesTable, db } from "@workspace/db";
import type { FreeCalendarStatus } from "../lib/allowance.ts";
import { ensureCalendarGeneration } from "../lib/calendarGeneration";
import { committedSql, livePreviewSql } from "../lib/committed.ts";
import { FREE_CALENDAR_RULE } from "../lib/freeMonth.ts";
import { sendError } from "../lib/http";
import { logger } from "../lib/logger";
import { moderateText, ModerationUnavailableError } from "../lib/moderation.ts";
import { toDetail } from "../lib/serialize";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function owned(id: string, ownerId: string) {
  return and(
    eq(calendarsTable.id, id),
    eq(calendarsTable.ownerId, ownerId),
    isNull(calendarsTable.deletedAt),
  );
}

/** The owner's committed calendar (never a preview, never deleted). */
export function ownedCalendar(id: string, ownerId: string): SQL {
  return and(owned(id, ownerId), committedSql())!;
}

/** The owner's preview that can still be shown or approved. */
export function ownedPreview(id: string, ownerId: string, now: Date): SQL {
  return and(owned(id, ownerId), livePreviewSql(now))!;
}

/** The owner's row, committed or not (for telling the two apart). */
export function ownedRow(id: string, ownerId: string): SQL {
  return owned(id, ownerId)!;
}

/** The row as the API's CalendarDetail, or null if `where` matches nothing. */
export async function loadDetailWhere(tx: Tx | typeof db, where: SQL) {
  const [calendar] = await tx.select().from(calendarsTable).where(where);
  if (!calendar) return null;
  ensureCalendarGeneration(calendar);
  const days = await tx
    .select()
    .from(calendarDaysTable)
    .where(eq(calendarDaysTable.calendarId, calendar.id));
  return toDetail(calendar, days, new Date());
}

export async function enforceModeration(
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

/** 403 when no free (or paid extra) calendar is available. */
export function sendFreeBlocked(
  res: Response,
  free: Exclude<FreeCalendarStatus, { available: true }>,
) {
  if (free.reason === "pending") {
    sendError(
      res,
      403,
      "free_calendar_pending",
      `${FREE_CALENDAR_RULE} Your current free calendar isn’t finished yet. Finish it first; your next one unlocks one month after you approved its Day 1.`,
    );
    return;
  }
  // The website shows this date in the viewer's own locale and time zone.
  const when = free.nextEligibleAt.toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  });
  sendError(
    res,
    403,
    "generation_interval",
    `${FREE_CALENDAR_RULE} Your next free calendar unlocks on ${when} UTC. Your existing calendars are still available.`,
    { nextEligibleAt: free.nextEligibleAt },
  );
}

export function sendBusy(res: Response, status: "previewing" | "generating") {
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
export async function deleteDayImage(tx: Tx, calendarId: string, dayNumber: number) {
  await tx
    .delete(dayImagesTable)
    .where(
      and(
        eq(dayImagesTable.calendarId, calendarId),
        eq(dayImagesTable.dayNumber, dayNumber),
      ),
    );
}
