/**
 * Product rules from docs/advent-calendar-product-design.md, kept free of I/O
 * so they can be unit-tested. Routes must call these; the UI only mirrors them.
 */
import { randomBytes } from "node:crypto";

export const DAYS_PER_CALENDAR = 24;
export const FREE_GENERATION_INTERVAL_DAYS = 25;
export const FREE_OWNED_CALENDAR_LIMIT = 1;
/** Paid limit is an open product decision; `null` means unlimited for now. */
export const PAID_OWNED_CALENDAR_LIMIT: number | null = null;

const DAY_MS = 24 * 60 * 60 * 1000;

export type Plan = "free" | "paid";

export type CreateEligibility =
  | { ok: true }
  | {
      ok: false;
      reason:
        "free_calendar_limit" | "paid_calendar_limit" | "generation_interval";
      /** When the generation interval ends, if that is the blocker. */
      nextEligibleAt?: Date;
    };

/**
 * Whether the user may create (generate) another calendar now.
 * Free: one owned calendar at a time, and one creation per 25 days counted
 * from the last creation (deleting a calendar does not reset it).
 */
export function checkCreateEligibility(input: {
  plan: Plan;
  activeOwnedCount: number;
  lastGenerationAt: Date | null;
  now: Date;
}): CreateEligibility {
  const { plan, activeOwnedCount, lastGenerationAt, now } = input;

  if (plan === "paid") {
    if (
      PAID_OWNED_CALENDAR_LIMIT !== null &&
      activeOwnedCount >= PAID_OWNED_CALENDAR_LIMIT
    ) {
      return { ok: false, reason: "paid_calendar_limit" };
    }
    return { ok: true };
  }

  if (lastGenerationAt) {
    const nextEligibleAt = new Date(
      lastGenerationAt.getTime() + FREE_GENERATION_INTERVAL_DAYS * DAY_MS,
    );
    if (now < nextEligibleAt) {
      return { ok: false, reason: "generation_interval", nextEligibleAt };
    }
  }

  if (activeOwnedCount >= FREE_OWNED_CALENDAR_LIMIT) {
    return { ok: false, reason: "free_calendar_limit" };
  }

  return { ok: true };
}

/** Next time a free user may generate, or null if they can now / are paid. */
export function nextEligibleGenerationAt(input: {
  plan: Plan;
  lastGenerationAt: Date | null;
  now: Date;
}): Date | null {
  if (input.plan === "paid" || !input.lastGenerationAt) return null;
  const next = new Date(
    input.lastGenerationAt.getTime() + FREE_GENERATION_INTERVAL_DAYS * DAY_MS,
  );
  return input.now < next ? next : null;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Calendar date (YYYY-MM-DD) of `now` in `timeZone`. */
export function localDate(now: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function dateOnlyToUtcMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * How many days are open: Day N opens at local midnight of
 * `startDate + (N - 1)` in the calendar's time zone. Same for every viewer.
 * Returns 0 before the start date or when no start date is set.
 */
export function unlockedDayCount(
  startDate: string | null,
  timeZone: string,
  now: Date,
): number {
  if (!startDate) return 0;
  const today = localDate(now, timeZone);
  const elapsed = Math.round(
    (dateOnlyToUtcMs(today) - dateOnlyToUtcMs(startDate)) / DAY_MS,
  );
  return Math.max(0, Math.min(DAYS_PER_CALENDAR, elapsed + 1));
}

/** Unguessable, URL-safe share token (192 bits). */
export function newShareToken(): string {
  return randomBytes(24).toString("base64url");
}
