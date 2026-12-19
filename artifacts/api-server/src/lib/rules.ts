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

/** `null` means no limit. */
export type PlanLimits = Record<
  Plan,
  { ownedCalendars: number | null; generationIntervalDays: number | null }
>;

/**
 * The free-plan limits described in the product design (one calendar at a
 * time, one creation every 25 days). Kept so they can be switched back on.
 */
export const PRODUCT_DESIGN_PLAN_LIMITS: PlanLimits = {
  free: { ownedCalendars: 1, generationIntervalDays: 25 },
  paid: { ownedCalendars: null, generationIntervalDays: null },
};

/**
 * The intended launch rule (owner decision, 2026-12-18): every user, free or
 * paid, has one calendar at a time and there is no creation interval.
 */
export const ONE_CALENDAR_PLAN_LIMITS: PlanLimits = {
  free: { ownedCalendars: 1, generationIntervalDays: null },
  paid: { ownedCalendars: 1, generationIntervalDays: null },
};

const UNLIMITED_PLAN_LIMITS: PlanLimits = {
  free: { ownedCalendars: null, generationIntervalDays: null },
  paid: { ownedCalendars: null, generationIntervalDays: null },
};

/**
 * Limits the API enforces today.
 *
 * TODO(before launch): set back to ONE_CALENDAR_PLAN_LIMITS. The limit is off
 * only so the owner can create many calendars while testing (2026-12-18).
 */
export const ACTIVE_PLAN_LIMITS: PlanLimits = UNLIMITED_PLAN_LIMITS;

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
 * Whether the user may create (generate) another calendar now. The interval
 * is counted from the last creation, so deleting a calendar does not reset it.
 */
export function checkCreateEligibility(input: {
  plan: Plan;
  activeOwnedCount: number;
  lastGenerationAt: Date | null;
  now: Date;
  limits?: PlanLimits;
}): CreateEligibility {
  const { plan, activeOwnedCount } = input;
  const limits = input.limits ?? ACTIVE_PLAN_LIMITS;

  const nextEligibleAt = nextEligibleGenerationAt(input);
  if (nextEligibleAt) {
    return { ok: false, reason: "generation_interval", nextEligibleAt };
  }

  const owned = limits[plan].ownedCalendars;
  if (owned !== null && activeOwnedCount >= owned) {
    return {
      ok: false,
      reason: plan === "paid" ? "paid_calendar_limit" : "free_calendar_limit",
    };
  }

  return { ok: true };
}

/** End of the running generation interval, or null if none is running. */
export function nextEligibleGenerationAt(input: {
  plan: Plan;
  lastGenerationAt: Date | null;
  now: Date;
  limits?: PlanLimits;
}): Date | null {
  const interval = (input.limits ?? ACTIVE_PLAN_LIMITS)[input.plan]
    .generationIntervalDays;
  if (interval === null || !input.lastGenerationAt) return null;
  const next = new Date(input.lastGenerationAt.getTime() + interval * DAY_MS);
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
