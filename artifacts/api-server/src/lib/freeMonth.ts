/**
 * The free calendar's reset date, kept apart from everything else so the
 * rule lives in one place (owner decision, 2026-12-20):
 *
 *   One free calendar per month. The next one unlocks one calendar month
 *   after Day 1 was approved: the same day of the following month, at the
 *   same time of day, in UTC.
 *
 * When the following month has no such day (the 29th-31st), it unlocks on
 * the 1st of the month after that, at the same time: Jan 31 -> Mar 1,
 * Jan 29 -> Feb 29 in a leap year but Mar 1 otherwise, Mar 31 -> May 1.
 * Never a flat 30 days, and never JavaScript's Date overflow.
 *
 * Paid extra calendars (Stripe billing periods) have nothing to do with this.
 */

function daysInUtcMonth(year: number, monthIndex: number): number {
  // Day 0 of the next month is the last day of this one.
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** When the next free calendar unlocks, for a free calendar approved at `approvedAt`. */
export function freeCalendarResetAt(approvedAt: Date): Date {
  if (Number.isNaN(approvedAt.getTime())) {
    throw new RangeError("approvedAt is not a valid date");
  }
  const year = approvedAt.getUTCFullYear();
  const month = approvedAt.getUTCMonth();
  const day = approvedAt.getUTCDate();
  const time = [
    approvedAt.getUTCHours(),
    approvedAt.getUTCMinutes(),
    approvedAt.getUTCSeconds(),
    approvedAt.getUTCMilliseconds(),
  ] as const;

  const nextYear = month === 11 ? year + 1 : year;
  const nextMonth = (month + 1) % 12;
  if (day <= daysInUtcMonth(nextYear, nextMonth)) {
    return new Date(Date.UTC(nextYear, nextMonth, day, ...time));
  }
  // No such day next month: the 1st of the month after it.
  const afterYear = nextMonth === 11 ? nextYear + 1 : nextYear;
  const afterMonth = (nextMonth + 1) % 12;
  return new Date(Date.UTC(afterYear, afterMonth, 1, ...time));
}

/** User-facing wording of the rule (website and API messages). */
export const FREE_CALENDAR_RULE =
  "One free calendar per month. Your next calendar unlocks one month after you approve Day 1.";
