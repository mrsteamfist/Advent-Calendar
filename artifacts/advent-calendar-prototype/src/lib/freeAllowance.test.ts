import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowanceBlockedMessage,
  allowanceErrorMessage,
  FREE_CALENDAR_RULE,
  formatNextEligible,
} from './freeAllowance.ts';

const NEXT = '2027-01-14T23:30:00.000Z';
// ICU versions differ in which space they put before AM/PM.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('free allowance copy', () => {
  it('states the rule for both lengths', () => {
    assert.equal(
      FREE_CALENDAR_RULE,
      'You can create one free calendar every 25 days, whether you choose 12 or 24 days.',
    );
  });

  it('shows the next date in the viewer’s locale and time zone', () => {
    assert.equal(plain(formatNextEligible(NEXT, 'en-US', 'America/Los_Angeles')), 'January 14, 2027 at 3:30 PM');
    // Already the 15th in Auckland, and day-first in British English.
    assert.equal(plain(formatNextEligible(NEXT, 'en-GB', 'Pacific/Auckland')), '15 January 2027 at 12:30');
    assert.match(formatNextEligible(NEXT, 'de-DE', 'Europe/Berlin'), /15\. Januar 2027/);
  });

  it('tells a blocked account when it can create again and that its calendars remain', () => {
    const message = plain(allowanceBlockedMessage(NEXT, 'en-US', 'UTC'));
    assert.equal(
      message,
      `${FREE_CALENDAR_RULE} Your next free calendar can be created from January 14, 2027 at 11:30 PM. Your existing calendars are still available.`,
    );
  });

  it('recognizes only the API’s allowance error', () => {
    assert.match(
      allowanceErrorMessage({ error: 'generation_interval', message: 'x', nextEligibleAt: NEXT }) ?? '',
      /^You can create one free calendar every 25 days/,
    );
    assert.equal(allowanceErrorMessage({ error: 'generation_interval', message: 'x' }), null);
    assert.equal(allowanceErrorMessage({ error: 'validation_error', nextEligibleAt: NEXT }), null);
    assert.equal(allowanceErrorMessage(undefined), null);
    assert.equal(allowanceErrorMessage('nope'), null);
  });
});
