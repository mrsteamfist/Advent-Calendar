/**
 * Server-side AI generation, in two stages:
 *
 * 1. Preview (`previewing` -> `preview_ready`): Day 1's text and an
 *    illustration, on an uncommitted preview (lib/committed.ts). The owner
 *    approves it (which commits and charges the calendar) or asks for
 *    another. A preview that fails is still `preview_ready`, with an error
 *    and no Day 1, so it never looks like a calendar.
 * 2. Full (`generating` -> `complete` | `failed`), on a committed calendar
 *    only: every remaining empty day,
 *    up to the calendar's saved `dayCount` (12 or 24); then, for Art and
 *    Build, a picture for every day that lacks one (Day 1 keeps its preview
 *    image). Text-first types get no images past the Day 1 preview.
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
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  calendarDaysTable,
  calendarsTable,
  db,
  type Calendar,
  type CalendarDay,
} from "@workspace/db";
import { finalizeFreeUsage } from "./allowance.ts";
import { committedSql, livePreviewSql } from "./committed.ts";
import { typeIsImageFirst } from "./dayContent.ts";
import { storeDayImage } from "./dayImages";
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
/** Images generated at once (Art and Build); images are slower and costlier. */
export const IMAGE_CONCURRENCY = 2;
/** Upper bound on text/picture passes in one run (each pass skips failures). */
const MAX_PASSES = 6;
/** Tries per day before the run gives up on it. */
const ATTEMPTS_PER_DAY = 3;
/** A run that has not checked in for this long is treated as stopped. */
export const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

/** Shown with a preview whose text worked but whose image did not. */
export const PREVIEW_IMAGE_FAILED_NOTE =
  "The preview image could not be made. Try again for a new preview, or continue without an image.";

/** Same, for Art and Build, whose every day needs its picture. */
export const PREVIEW_IMAGE_RETRIED_NOTE =
  "Day 1’s picture couldn’t be made. Try a different Day 1, or keep it and we’ll make the picture along with the rest of the calendar.";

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
      await markFinished(
        calendarId,
        "previewing",
        "preview_ready",
        "Day 1 couldn’t be made this time. Select “Try a different Day 1” for a new preview.",
      );
      await markFinished(
        calendarId,
        "generating",
        "failed",
        "Generation stopped unexpectedly. Finished days were saved. Select “Finish the calendar” to try again.",
      );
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
 * Resume a running calendar or preview whose run has stopped (instance
 * restarted or scaled down). Cheap to call on every read. Callers pass only
 * committed calendars or live previews, so an expired preview never resumes.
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
        // Committed calendars, and previews still young enough to approve.
        sql`(${committedSql()} or ${livePreviewSql(new Date())})`,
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

/**
 * Move a run to its end state, if it is still in `from`. Finishing a full
 * run (`complete`) also stores the next free calendar date, from Day 1's
 * approval, in the same transaction (lib/allowance.ts), so the date exists
 * exactly when the calendar does; a repeat finish changes nothing.
 */
async function markFinished(
  calendarId: string,
  from: RunningStatus,
  to: "preview_ready" | "complete" | "failed",
  error: string | null,
) {
  await db.transaction(async (tx) => {
    const now = new Date();
    const moved = await tx
      .update(calendarsTable)
      .set({
        generationStatus: to,
        generationError: error,
        generationHeartbeatAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(calendarsTable.id, calendarId),
          eq(calendarsTable.generationStatus, from),
          isNull(calendarsTable.deletedAt),
        ),
      )
      .returning({ id: calendarsTable.id });
    if (moved.length && to === "complete") {
      await finalizeFreeUsage(tx, calendarId, now, "completed");
    }
  });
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

/**
 * Attach an image to a day if the run is still current, the day still has no
 * image, and its text is unchanged since the image was started. So a resumed
 * or duplicate run never replaces a picture that already landed, or attaches
 * one made from different text.
 */
async function saveDayImage(
  calendarId: string,
  status: RunningStatus,
  dayNumber: number,
  image: GeneratedImage,
  madeFrom: { title: string | null; body: string | null },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockActive(tx, calendarId, status))) return false;
    const [day] = await tx
      .select()
      .from(calendarDaysTable)
      .where(
        and(
          eq(calendarDaysTable.calendarId, calendarId),
          eq(calendarDaysTable.dayNumber, dayNumber),
        ),
      );
    if (
      !day ||
      day.imageKey ||
      day.title !== madeFrom.title ||
      day.body !== madeFrom.body
    ) {
      return false;
    }
    await storeDayImage(tx, calendarId, dayNumber, image);
    await tx
      .update(calendarsTable)
      .set({ generationHeartbeatAt: new Date(), updatedAt: new Date() })
      .where(eq(calendarsTable.id, calendarId));
    return true;
  });
}

/** Generate a day's image from its saved text, with retries. */
async function generateImageForDay(
  calendar: Calendar,
  day: CalendarDay,
): Promise<GeneratedImage> {
  const prompt = buildDayImagePrompt(
    calendar,
    { title: day.title ?? "", body: day.body ?? "", content: day.content },
    day.dayNumber,
  );
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS_PER_DAY; attempt++) {
    if (attempt > 1) {
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs * (attempt - 1)),
      );
    }
    try {
      return await generateDayImage(prompt);
    } catch (error) {
      lastError = error;
      logger.warn(
        { err: error, calendarId: calendar.id, dayNumber: day.dayNumber, attempt },
        "day image attempt failed",
      );
    }
  }
  throw lastError;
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

  // A resumed run (or a Day 1 rewrite) may find the text already saved;
  // then only the image is left.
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
        "preview_ready",
        error instanceof GenerationError
          ? `${error.message} Select “Try a different Day 1” for a new preview.`
          : "Day 1 couldn’t be written. Select “Try a different Day 1” for a new preview.",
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
        buildDayImagePrompt(
          calendar,
          { title: day1.title, body: day1.body ?? "", content: day1.content },
          1,
        ),
      );
      await saveDayImage(calendarId, "previewing", 1, image, day1);
    } catch (error) {
      // The text is still a usable preview; say the image is missing.
      logger.warn({ err: error, calendarId }, "preview image failed");
      note = typeIsImageFirst(calendar.type)
        ? PREVIEW_IMAGE_RETRIED_NOTE
        : PREVIEW_IMAGE_FAILED_NOTE;
    }
  }
  await markFinished(calendarId, "previewing", "preview_ready", note);
}

/**
 * Run `work` over `queue` with at most `limit` at once. Stops early (and
 * returns false) if the calendar stops being an active `generating` draft.
 */
async function drain(
  calendarId: string,
  queue: number[],
  limit: number,
  work: (dayNumber: number) => Promise<void>,
): Promise<boolean> {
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
      await work(dayNumber);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, worker),
  );
  return !cancelled;
}

/**
 * Stage 2: every remaining empty day, then (Art and Build only) a picture for
 * every written day that has none, Day 1 included if its preview image
 * failed. The work list is read from the database on each pass, so a resumed
 * run only does what is missing, and a day rewritten mid-run is picked up.
 */
async function runGeneration(calendarId: string): Promise<void> {
  const calendar = await loadActive(calendarId, "generating");
  if (!calendar) return;
  await heartbeat(calendarId);

  const wantsImages = typeIsImageFirst(calendar.type);
  const textFailures = new Map<number, unknown>();
  const imageFailures = new Map<number, unknown>();

  // Each pass either writes text or makes pictures; failed days are not
  // retried within the run, so this ends after a handful of passes.
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const days = await loadDays(calendarId);
    const byNumber = new Map(days.map((d) => [d.dayNumber, d]));
    const textQueue = dayNumbers(calendar.dayCount).filter((n) => {
      const day = byNumber.get(n);
      return (!day || !dayHasContent(day)) && !textFailures.has(n);
    });
    if (textQueue.length) {
      const ok = await drain(calendarId, textQueue, CONCURRENCY, async (n) => {
        try {
          const generated = await generateSafeDay(calendar, n);
          await saveDay(calendarId, "generating", n, generated);
        } catch (error) {
          textFailures.set(n, error);
          await heartbeat(calendarId);
        }
      });
      if (!ok) return;
      continue;
    }

    const imageQueue = wantsImages
      ? dayNumbers(calendar.dayCount).filter((n) => {
          const day = byNumber.get(n);
          return (
            day && dayHasContent(day) && !day.imageKey && !imageFailures.has(n)
          );
        })
      : [];
    if (!imageQueue.length) break;
    const ok = await drain(
      calendarId,
      imageQueue,
      IMAGE_CONCURRENCY,
      async (n) => {
        // Re-read: another run may have pictured the day since the pass began.
        const day = (await loadDays(calendarId)).find((d) => d.dayNumber === n);
        if (!day || !dayHasContent(day) || day.imageKey) return;
        try {
          const image = await generateImageForDay(calendar, day);
          await saveDayImage(calendarId, "generating", n, image, day);
        } catch (error) {
          imageFailures.set(n, error);
          await heartbeat(calendarId);
        }
      },
    );
    if (!ok) return;
  }

  if (!textFailures.size && !imageFailures.size) {
    await markFinished(calendarId, "generating", "complete", null);
    return;
  }
  const list = (m: Map<number, unknown>) =>
    [...m.keys()].sort((a, b) => a - b).join(", ");
  const first = [...textFailures.values(), ...imageFailures.values()][0];
  const reason =
    first instanceof GenerationError
      ? first.message
      : "The AI service had trouble.";
  const parts = [
    textFailures.size ? `Days not written: ${list(textFailures)}.` : null,
    imageFailures.size ? `Pictures not made: ${list(imageFailures)}.` : null,
  ].filter(Boolean);
  logger.error(
    { calendarId, days: list(textFailures), images: list(imageFailures), err: first },
    "calendar generation left work undone",
  );
  await markFinished(
    calendarId,
    "generating",
    "failed",
    `${reason} ${parts.join(" ")} Finished days were saved. Select “Finish the calendar” to try again.`,
  );
}
