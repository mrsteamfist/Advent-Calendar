import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWANCE_PENDING_MESSAGE,
  allowanceBlockedMessage,
  allowanceErrorMessage,
  createBlockedText,
  FREE_CALENDAR_COUNTED,
  FREE_CALENDAR_RULE,
  formatNextEligible,
} from './freeAllowance.ts';

const NEXT = '2027-01-14T23:30:00.000Z';
// ICU versions differ in which space they put before AM/PM.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('free allowance copy', () => {
  it('uses the owner’s wording', () => {
    assert.equal(
      FREE_CALENDAR_RULE,
      'One free calendar per month. Your next calendar unlocks one month after you approve Day 1.',
    );
    assert.match(FREE_CALENDAR_COUNTED, /Approving Day 1 makes it your calendar/);
    assert.match(FREE_CALENDAR_COUNTED, /can’t be restarted/);
    assert.doesNotMatch(`${FREE_CALENDAR_RULE} ${FREE_CALENDAR_COUNTED}`, /25 days|draft/i);
  });

  it('shows the unlock date and time in the viewer’s locale and time zone', () => {
    assert.equal(plain(formatNextEligible(NEXT, 'en-US', 'America/Los_Angeles')), 'January 14, 2027 at 3:30 PM');
    // Already the 15th in Auckland, and day-first in British English.
    assert.equal(plain(formatNextEligible(NEXT, 'en-GB', 'Pacific/Auckland')), '15 January 2027 at 12:30');
    assert.match(formatNextEligible(NEXT, 'de-DE', 'Europe/Berlin'), /15\. Januar 2027/);
  });

  it('tells a blocked account when its next calendar unlocks and that its calendars remain', () => {
    assert.equal(
      plain(allowanceBlockedMessage(NEXT, 'en-US', 'UTC')),
      `${FREE_CALENDAR_RULE} Your next free calendar unlocks on January 14, 2027 at 11:30 PM. Your existing calendars are still available.`,
    );
  });

  it('explains an unfinished free calendar', () => {
    assert.match(ALLOWANCE_PENDING_MESSAGE, /isn’t finished yet/);
    assert.equal(createBlockedText({ createBlockedReason: 'free_calendar_pending', nextEligibleGenerationAt: null }), ALLOWANCE_PENDING_MESSAGE);
    assert.match(
      createBlockedText({ createBlockedReason: 'generation_interval', nextEligibleGenerationAt: NEXT }),
      /^One free calendar per month\..*unlocks on/,
    );
  });

  it('recognizes only the API’s allowance errors', () => {
    assert.match(
      allowanceErrorMessage({ error: 'generation_interval', message: 'x', nextEligibleAt: NEXT }) ?? '',
      /^One free calendar per month/,
    );
    assert.equal(allowanceErrorMessage({ error: 'free_calendar_pending', message: 'x' }), ALLOWANCE_PENDING_MESSAGE);
    assert.equal(allowanceErrorMessage({ error: 'generation_interval', message: 'x' }), null);
    assert.equal(allowanceErrorMessage({ error: 'validation_error', nextEligibleAt: NEXT }), null);
    assert.equal(allowanceErrorMessage(undefined), null);
    assert.equal(allowanceErrorMessage('nope'), null);
  });
});
