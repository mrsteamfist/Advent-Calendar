/**
 * Server-side AI generation for draft calendars, in two stages:
 *
 * 1. Preview (`previewing` -> `preview_ready`): Day 1's text and an
 *    illustration. The owner accepts it or asks for another.
 * 2. Full (`generating` -> `complete` | `failed`): every remaining empty day,
 *    up to the calendar's saved `dayCount` (12 or 24).
 *    The accepted preview stays as Day 1.
 *
 * Runs in the background after the request that starts it. Progress lives in
 * the database, not in memory: each day is saved as it lands and the run
 * refreshes `generationHeartbeatAt`. Replit autoscale can pause or stop an
 * instance between requests, so a run whose heartbeat goes stale is resumed
 * by `ensureCalendarGeneration` (called when the owner loads the calendar)
 * and by `resumeStalledGenerations` at boot. A day is only written while it
 * is still empty, so a resumed or duplicate run never overwrites content.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import {
  calendarDaysTable,
  calendarsTable,
  dayImagesTable,
  db,
  type Calendar,
} from "@workspace/db";
import {
  buildDayImagePrompt,
  flattenGeneratedDayForModeration,
  generateCalendarDayContent,
  generateDayImage,
  GenerationError,
  type GeneratedDayPayload,
  type GeneratedImage,
} from "./generator";
import { logger } from "./logger";
import { moderateText } from "./moderation.ts";
import { dayNumbers } from "./rules.ts";
import { dayHasContent } from "./serialize";

/** Days generated at once; small enough for the AI provider's rate limits. */
const CONCURRENCY = 3;
/** Tries per day before the run gives up on it. */
const ATTEMPTS_PER_DAY = 3;
/** A run that has not checked in for this long is treated as stopped. */
export const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

/** Shown with a preview whose text worked but whose image did not. */
export const PREVIEW_IMAGE_FAILED_NOTE =
  "The preview image could not be made. Try again for a new preview, or continue without an image.";

type RunningStatus = "previewing" | "generating";
const RUNNING_STATUSES: RunningStatus[] = ["previewing", "generating"];

let retryDelayMs = 1000;

/** Tests shorten the pause between retries of a failed day. */
export function setGenerationRetryDelayForTests(ms: number) {
  retryDelayMs = ms;
}

/** Runs on this instance, by calendar id. */
const running = new Map<string, Promise<void>>();

/** Resolves when this instance's run for the calendar (if any) finishes. */
export function waitForCalendarGeneration(calendarId: string): Promise<void> {
  return running.get(calendarId) ?? Promise.resolve();
}

/** Start the run the calendar's status calls for, unless one is going here. */
export function startCalendarGeneration(calendarId: string): void {
  if (running.has(calendarId)) return;
  const run = runForCurrentStatus(calendarId)
    .catch(async (err) => {
      logger.error({ err, calendarId }, "calendar generation crashed");
      for (const from of RUNNING_STATUSES) {
        await markFinished(
          calendarId,
          from,
          "failed",
          "Generation stopped unexpectedly. Please try again.",
        );
      }
    })
    .finally(() => running.delete(calendarId));
  running.set(calendarId, run);
}

function isRunningStatus(status: Calendar["generationStatus"]): status is RunningStatus {
  return (RUNNING_STATUSES as string[]).includes(status);
}

function isStale(calendar: Calendar, now: Date): boolean {
  const beat = calendar.generationHeartbeatAt;
  return !beat || now.getTime() - beat.getTime() > HEARTBEAT_STALE_MS;
}

/**
 * Resume a running calendar whose run has stopped (instance restarted or
 * scaled down). Cheap to call on every read.
 */
export function ensureCalendarGeneration(calendar: Calendar): void {
  if (
    calendar.status === "draft" &&
    isRunningStatus(calendar.generationStatus) &&
    !running.has(calendar.id) &&
    isStale(calendar, new Date())
  ) {
    startCalendarGeneration(calendar.id);
  }
}

/** At boot: resume every run that was cut off. */
export async function resumeStalledGenerations(): Promise<void> {
  const cutoff = new Date(Date.now() - HEARTBEAT_STALE_MS);
  const stalled = await db
    .select({ id: calendarsTable.id })
    .from(calendarsTable)
    .where(
      and(
        eq(calendarsTable.status, "draft"),
        inArray(calendarsTable.generationStatus, RUNNING_STATUSES),
        isNull(calendarsTable.deletedAt),
        or(
          isNull(calendarsTable.generationHeartbeatAt),
          lt(calendarsTable.generationHeartbeatAt, cutoff),
        ),
      ),
    );
  for (const { id } of stalled) startCalendarGeneration(id);
  if (stalled.length) {
    logger.info({ count: stalled.length }, "resumed calendar generation");
  }
}

/** The calendar, if it is still a live draft in the given running status. */
async function loadActive(
  calendarId: string,
  status: RunningStatus,
): Promise<Calendar | null> {
  const [calendar] = await db
    .select()
    .from(calendarsTable)
    .where(
      and(eq(calendarsTable.id, calendarId), isNull(calendarsTable.deletedAt)),
    );
  if (
    !calendar ||
    calendar.status !== "draft" ||
    calendar.generationStatus !== status
  ) {
    return null;
  }
  return calendar;
}

async function heartbeat(calendarId: string) {
  await db
    .update(calendarsTable)
    .set({ generationHeartbeatAt: new Date() })
    .where(eq(calendarsTable.id, calendarId));
}

async function markFinished(
  calendarId: string,
  from: RunningStatus,
  to: "preview_ready" | "complete" | "failed",
  error: string | null,
) {
  await db
    .update(calendarsTable)
    .set({
      generationStatus: to,
      generationError: error,
      generationHeartbeatAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(calendarsTable.id, calendarId),
        eq(calendarsTable.generationStatus, from),
      ),
    );
}

async function loadDays(calendarId: string) {
  return db
    .select()
    .from(calendarDaysTable)
    .where(eq(calendarDaysTable.calendarId, calendarId));
}

/** Generate one day and pass its output through moderation, with retries. */
async function generateSafeDay(
  calendar: Calendar,
  dayNumber: number,
): Promise<GeneratedDayPayload> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS_PER_DAY; attempt++) {
    if (attempt > 1) {
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs * (attempt - 1)),
      );
    }
    try {
      const generated = await generateCalendarDayContent({
        calendar,
        dayNumber,
        existingDays: await loadDays(calendar.id),
      });
      const verdict = await moderateText(
        flattenGeneratedDayForModeration(generated),
      );
      if (verdict.allowed) return generated;
      // Blocked output: ask the model again rather than saving it.
      lastError = new GenerationError(
        `Day ${dayNumber} did not pass the content safety check.`,
      );
    } catch (error) {
      lastError = error;
    }
    logger.warn(
      { err: lastError, calendarId: calendar.id, dayNumber, attempt },
      "day generation attempt failed",
    );
  }
  throw lastError;
}

/**
 * Lock the calendar row; returns it only if it is still a live draft in the
 * expected running status, so deleted, published or restarted calendars are
 * never written to.
 */
async function lockActive(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  calendarId: string,
  status: RunningStatus,
) {
  const [locked] = await tx
    .select()
    .from(calendarsTable)
    .where(
      and(eq(calendarsTable.id, calendarId), isNull(calendarsTable.deletedAt)),
    )
    .for("update");
  return locked &&
    locked.status === "draft" &&
    locked.generationStatus === status
    ? locked
    : null;
}

/** Save a generated day if the run is still current and the day still empty. */
async function saveDay(
  calendarId: string,
  status: RunningStatus,
  dayNumber: number,
  generated: GeneratedDayPayload,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await lockActive(tx, calendarId, status))) return;
    const dayWhere = and(
      eq(calendarDaysTable.calendarId, calendarId),
      eq(calendarDaysTable.dayNumber, dayNumber),
    );
    const [day] = await tx.select().from(calendarDaysTable).where(dayWhere);
    if (!day || dayHasContent(day)) return;
    await tx
      .update(calendarDaysTable)
      .set({
        title: generated.title,
        body: generated.body,
        content: generated.content,
      })
      .where(dayWhere);
    await tx
      .update(calendarsTable)
      .set({ generationHeartbeatAt: new Date(), updatedAt: new Date() })
      .where(eq(calendarsTable.id, calendarId));
  });
}

/** Store an image and point the day at it, if the run is still current. */
async function saveDayImage(
  calendarId: string,
  status: RunningStatus,
  dayNumber: number,
  image: GeneratedImage,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await lockActive(tx, calendarId, status))) return;
    const imageKey = randomUUID();
    await tx
      .insert(dayImagesTable)
      .values({ calendarId, dayNumber, imageKey, ...image })
      .onConflictDoUpdate({
        target: [dayImagesTable.calendarId, dayImagesTable.dayNumber],
        set: { imageKey, ...image, createdAt: new Date() },
      });
    await tx
      .update(calendarDaysTable)
      .set({ imageKey })
      .where(
        and(
          eq(calendarDaysTable.calendarId, calendarId),
          eq(calendarDaysTable.dayNumber, dayNumber),
        ),
      );
  });
}

async function runForCurrentStatus(calendarId: string): Promise<void> {
  const [calendar] = await db
    .select()
    .from(calendarsTable)
    .where(eq(calendarsTable.id, calendarId));
  if (calendar?.generationStatus === "previewing") {
    await runPreview(calendarId);
  } else if (calendar?.generationStatus === "generating") {
    await runGeneration(calendarId);
  }
}

/** Stage 1: Day 1's text and illustration. */
async function runPreview(calendarId: string): Promise<void> {
  const calendar = await loadActive(calendarId, "previewing");
  if (!calendar) return;
  await heartbeat(calendarId);

  // A resumed run may find the text already saved; then only the image is left.
  let day1 = (await loadDays(calendarId)).find((d) => d.dayNumber === 1);
  if (!day1 || !dayHasContent(day1)) {
    try {
      const generated = await generateSafeDay(calendar, 1);
      await saveDay(calendarId, "previewing", 1, generated);
    } catch (error) {
      logger.error({ err: error, calendarId }, "preview generation failed");
      await markFinished(
        calendarId,
        "previewing",
        "failed",
        error instanceof GenerationError
          ? `${error.message} Select “Try again” for a new preview.`
          : "The preview could not be written. Select “Try again” for a new preview.",
      );
      return;
    }
    day1 = (await loadDays(calendarId)).find((d) => d.dayNumber === 1);
  }
  if (!day1?.title || !(await loadActive(calendarId, "previewing"))) return;

  let note: string | null = null;
  if (!day1.imageKey) {
    try {
      await heartbeat(calendarId);
      const image = await generateDayImage(
        buildDayImagePrompt(calendar, {
          title: day1.title,
          body: day1.body ?? "",
          content: day1.content,
        }),
      );
      await saveDayImage(calendarId, "previewing", 1, image);
    } catch (error) {
      // The text is still a usable preview; say the image is missing.
      logger.warn({ err: error, calendarId }, "preview image failed");
      note = PREVIEW_IMAGE_FAILED_NOTE;
    }
  }
  await markFinished(calendarId, "previewing", "preview_ready", note);
}

/** Stage 2: every remaining empty day. */
async function runGeneration(calendarId: string): Promise<void> {
  const calendar = await loadActive(calendarId, "generating");
  if (!calendar) return;
  await heartbeat(calendarId);

  const days = await loadDays(calendarId);
  const queue = dayNumbers(calendar.dayCount).filter((n) => {
    const day = days.find((d) => d.dayNumber === n);
    return !day || !dayHasContent(day);
  });

  const failures: { dayNumber: number; error: unknown }[] = [];
  let cancelled = false;

  const worker = async () => {
    while (!cancelled) {
      // Take the day before any await: another worker may empty the queue
      // in the meantime, and a stale length check would yield `undefined`.
      const dayNumber = queue.shift();
      if (dayNumber === undefined) return;
      // Stop if the calendar was deleted or published mid-run.
      if (!(await loadActive(calendarId, "generating"))) {
        cancelled = true;
        return;
      }
      try {
        const generated = await generateSafeDay(calendar, dayNumber);
        await saveDay(calendarId, "generating", dayNumber, generated);
      } catch (error) {
        failures.push({ dayNumber, error });
        await heartbeat(calendarId);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker),
  );
  if (cancelled) return;

  if (!failures.length) {
    await markFinished(calendarId, "generating", "complete", null);
    return;
  }
  const dayList = failures
    .map((f) => f.dayNumber)
    .sort((a, b) => a - b)
    .join(", ");
  const first = failures[0].error;
  const reason =
    first instanceof GenerationError
      ? first.message
      : "The AI service had trouble.";
  logger.error(
    { calendarId, days: dayList, err: first },
    "calendar generation left days empty",
  );
  await markFinished(
    calendarId,
    "generating",
    "failed",
    `${reason} Days not written: ${dayList}. Finished days were saved. Select “Generate remaining days” to try again.`,
  );
}
