/**
 * Website copy for the free calendar allowance. The API enforces the rule
 * (api-server/src/lib/allowance.ts, freeMonth.ts); this only words it and
 * shows the unlock date and time in the viewer's own locale and time zone.
 */

/** The owner's wording (2026-12-20). */
export const FREE_CALENDAR_RULE =
  'One free calendar per month. Your next calendar unlocks one month after you approve Day 1.';

/** When a calendar becomes yours, and what can't be undone. */
export const FREE_CALENDAR_COUNTED =
  'Previews are free and aren’t saved. Approving Day 1 makes it your calendar: the rest is written to match, and it can’t be restarted. Deleting a calendar doesn’t give the free calendar back.';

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

/** What to tell a blocked account, with when its next calendar unlocks. */
export function allowanceBlockedMessage(
  nextEligibleAt: string,
  locale?: string | string[],
  timeZone?: string,
): string {
  return `${FREE_CALENDAR_RULE} Your next free calendar unlocks on ${formatNextEligible(nextEligibleAt, locale, timeZone)}. Your existing calendars are still available.`;
}

/** While the account's free calendar is still being made (or needs finishing). */
export const ALLOWANCE_PENDING_MESSAGE =
  `${FREE_CALENDAR_RULE} Your current free calendar isn’t finished yet. Open it from your calendars to finish it; your next one unlocks one month after you approved its Day 1.`;

/** The blocked message for an API error body, or null for other errors. */
export function allowanceErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { error, nextEligibleAt } = data as { error?: unknown; nextEligibleAt?: unknown };
  if (error === 'free_calendar_pending') return ALLOWANCE_PENDING_MESSAGE;
  if (error !== 'generation_interval' || typeof nextEligibleAt !== 'string') return null;
  return allowanceBlockedMessage(nextEligibleAt);
}

/** Why the account can't start a calendar now (from GET /me). */
export function createBlockedText(account: {
  createBlockedReason: string | null;
  nextEligibleGenerationAt: string | null;
}): string {
  if (account.createBlockedReason === 'generation_interval' && account.nextEligibleGenerationAt) {
    return allowanceBlockedMessage(account.nextEligibleGenerationAt);
  }
  if (account.createBlockedReason === 'free_calendar_pending') return ALLOWANCE_PENDING_MESSAGE;
  return 'You can’t start another calendar right now. Your existing calendars are still available.';
}
