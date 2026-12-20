/**
 * Product rules from docs/advent-calendar-product-design.md, kept free of I/O
 * so they can be unit-tested. Routes must call these; the UI only mirrors them.
 */
import { randomBytes } from "node:crypto";

/** The calendar lengths a creator can choose. */
export const CALENDAR_LENGTHS = [12, 24] as const;
export type CalendarLength = (typeof CALENDAR_LENGTHS)[number];
/** Used when no length is given, and for calendars made before the choice. */
export const DEFAULT_DAY_COUNT: CalendarLength = 24;

export function isCalendarLength(value: unknown): value is CalendarLength {
  return (CALENDAR_LENGTHS as readonly unknown[]).includes(value);
}

/** Day numbers 1..dayCount. */
export function dayNumbers(dayCount: number): number[] {
  return Array.from({ length: dayCount }, (_, i) => i + 1);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type Plan = "free" | "paid";

// The free calendar limit (one per month, reset one calendar month after
// Day 1 approval) lives in freeMonth.ts and allowance.ts.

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
 * Returns 0 before the start date or when no start date is set, and never
 * more than the calendar's `dayCount`.
 */
export function unlockedDayCount(
  startDate: string | null,
  timeZone: string,
  now: Date,
  dayCount: number,
): number {
  if (!startDate) return 0;
  const today = localDate(now, timeZone);
  const elapsed = Math.round(
    (dateOnlyToUtcMs(today) - dateOnlyToUtcMs(startDate)) / DAY_MS,
  );
  return Math.max(0, Math.min(dayCount, elapsed + 1));
}

/** Unguessable, URL-safe share token (192 bits). */
export function newShareToken(): string {
  return randomBytes(24).toString("base64url");
}
