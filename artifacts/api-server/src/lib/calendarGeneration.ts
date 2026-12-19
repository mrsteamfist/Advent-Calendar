/**
 * Server-side generation of every empty day in a draft calendar.
 *
 * Runs in the background after the request that starts it. Progress lives in
 * the database, not in memory: each day is saved as it lands and the run
 * refreshes `generationHeartbeatAt`. Replit autoscale can pause or stop an
 * instance between requests, so a run whose heartbeat goes stale is resumed
 * by `ensureCalendarGeneration` (called when the owner loads the calendar)
 * and by `resumeStalledGenerations` at boot. A day is only written while it
 * is still empty, so a resumed or duplicate run never overwrites content.
 */
import { and, eq, isNull, lt, or } from "drizzle-orm";
import {
  calendarDaysTable,
  calendarsTable,
  db,
  type Calendar,
} from "@workspace/db";
import {
  flattenGeneratedDayForModeration,
  generateCalendarDayContent,
  GenerationError,
  type GeneratedDayPayload,
} from "./generator";
import { logger } from "./logger";
import { moderateText } from "./moderation.ts";
import { DAYS_PER_CALENDAR } from "./rules.ts";
import { dayHasContent } from "./serialize";

/** Days generated at once; small enough for the AI provider's rate limits. */
const CONCURRENCY = 3;
/** Tries per day before the run gives up on it. */
const ATTEMPTS_PER_DAY = 3;
/** A run that has not checked in for this long is treated as stopped. */
export const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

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

/** Start a run on this instance unless one is already going here. */
export function startCalendarGeneration(calendarId: string): void {
  if (running.has(calendarId)) return;
  const run = runGeneration(calendarId)
    .catch((err) => {
      logger.error({ err, calendarId }, "calendar generation crashed");
      return markFinished(
        calendarId,
        "failed",
        "Generation stopped unexpectedly. Select “Generate remaining days” to continue.",
      );
    })
    .finally(() => running.delete(calendarId));
  running.set(calendarId, run);
}

function isStale(calendar: Calendar, now: Date): boolean {
  const beat = calendar.generationHeartbeatAt;
  return !beat || now.getTime() - beat.getTime() > HEARTBEAT_STALE_MS;
}

/**
 * Resume a `generating` calendar whose run has stopped (instance restarted or
 * scaled down). Cheap to call on every read.
 */
export function ensureCalendarGeneration(calendar: Calendar): void {
  if (
    calendar.status === "draft" &&
    calendar.generationStatus === "generating" &&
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
        eq(calendarsTable.generationStatus, "generating"),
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

/** The calendar, if it is still a live draft that should be generating. */
async function loadActive(calendarId: string): Promise<Calendar | null> {
  const [calendar] = await db
    .select()
    .from(calendarsTable)
    .where(
      and(eq(calendarsTable.id, calendarId), isNull(calendarsTable.deletedAt)),
    );
  if (
    !calendar ||
    calendar.status !== "draft" ||
    calendar.generationStatus !== "generating"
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
  status: "complete" | "failed",
  error: string | null,
) {
  await db
    .update(calendarsTable)
    .set({
      generationStatus: status,
      generationError: error,
      generationHeartbeatAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(calendarsTable.id, calendarId),
        eq(calendarsTable.generationStatus, "generating"),
      ),
    );
}

/** Generate one day and pass its output through moderation, with retries. */
async function generateSafeDay(
  calendar: Calendar,
  dayNumber: number,
): Promise<GeneratedDayPayload> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS_PER_DAY; attempt++) {
    if (attempt > 1) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt - 1)));
    }
    try {
      const existingDays = await db
        .select()
        .from(calendarDaysTable)
        .where(eq(calendarDaysTable.calendarId, calendar.id));
      const generated = await generateCalendarDayContent({
        calendar,
        dayNumber,
        existingDays,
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

/** Save a generated day if the calendar is still a draft and the day still empty. */
async function saveDay(
  calendarId: string,
  dayNumber: number,
  generated: GeneratedDayPayload,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(calendarsTable)
      .where(
        and(eq(calendarsTable.id, calendarId), isNull(calendarsTable.deletedAt)),
      )
      .for("update");
    if (!locked || locked.status !== "draft") return;
    const [day] = await tx
      .select()
      .from(calendarDaysTable)
      .where(
        and(
          eq(calendarDaysTable.calendarId, calendarId),
          eq(calendarDaysTable.dayNumber, dayNumber),
        ),
      );
    if (!day || dayHasContent(day)) return;
    await tx
      .update(calendarDaysTable)
      .set({
        title: generated.title,
        body: generated.body,
        content: generated.content,
      })
      .where(
        and(
          eq(calendarDaysTable.calendarId, calendarId),
          eq(calendarDaysTable.dayNumber, dayNumber),
        ),
      );
    await tx
      .update(calendarsTable)
      .set({ generationHeartbeatAt: new Date(), updatedAt: new Date() })
      .where(eq(calendarsTable.id, calendarId));
  });
}

async function runGeneration(calendarId: string): Promise<void> {
  const calendar = await loadActive(calendarId);
  if (!calendar) return;
  await heartbeat(calendarId);

  const days = await db
    .select()
    .from(calendarDaysTable)
    .where(eq(calendarDaysTable.calendarId, calendarId));
  const queue = Array.from({ length: DAYS_PER_CALENDAR }, (_, i) => i + 1).filter(
    (n) => {
      const day = days.find((d) => d.dayNumber === n);
      return !day || !dayHasContent(day);
    },
  );

  const failures: { dayNumber: number; error: unknown }[] = [];
  let cancelled = false;

  const worker = async () => {
    while (queue.length && !cancelled) {
      // Stop if the calendar was deleted or published mid-run.
      if (!(await loadActive(calendarId))) {
        cancelled = true;
        return;
      }
      const dayNumber = queue.shift()!;
      try {
        const generated = await generateSafeDay(calendar, dayNumber);
        await saveDay(calendarId, dayNumber, generated);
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
    await markFinished(calendarId, "complete", null);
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
    "failed",
    `${reason} Days not written: ${dayList}. Finished days were saved. Select “Generate remaining days” to try again.`,
  );
}
