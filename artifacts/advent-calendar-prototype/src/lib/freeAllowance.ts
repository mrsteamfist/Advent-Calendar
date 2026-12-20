/**
 * Website copy for the free calendar allowance. The API enforces the rule
 * (api-server/src/lib/allowance.ts); this only words it and shows the next
 * date in the viewer's own locale and time zone.
 */

export const FREE_CALENDAR_RULE =
  'You can create one free calendar every 25 days, whether you choose 12 or 24 days.';

/** When a free calendar is counted (keeping a Day 1 preview). */
export const FREE_CALENDAR_COUNTED =
  'It counts once you keep a Day 1 preview. Previews that fail or that you don’t keep never count, and deleting a calendar doesn’t reset the 25 days.';

/** `iso` as a date and time for the viewer, e.g. "January 14, 2027 at 9:30 AM". */
export function formatNextEligible(
  iso: string,
  locale?: string | string[],
  timeZone?: string,
): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(iso));
}

/** What to tell a blocked account, with the next date it can create one. */
export function allowanceBlockedMessage(
  nextEligibleAt: string,
  locale?: string | string[],
  timeZone?: string,
): string {
  return `${FREE_CALENDAR_RULE} Your next free calendar can be created from ${formatNextEligible(nextEligibleAt, locale, timeZone)}. Your existing calendars are still available.`;
}

/** The blocked message for an API error body, or null for other errors. */
export function allowanceErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { error, nextEligibleAt } = data as { error?: unknown; nextEligibleAt?: unknown };
  if (error !== 'generation_interval' || typeof nextEligibleAt !== 'string') return null;
  return allowanceBlockedMessage(nextEligibleAt);
}
