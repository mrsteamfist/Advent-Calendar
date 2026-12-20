import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { freeCalendarResetAt } from "./freeMonth.ts";

const reset = (iso: string) => freeCalendarResetAt(new Date(iso)).toISOString();

describe("freeCalendarResetAt: one calendar month after approval, UTC", () => {
  it("keeps the same day and time of day", () => {
    assert.equal(reset("2027-03-05T14:30:15.250Z"), "2027-04-05T14:30:15.250Z");
    assert.equal(reset("2027-01-15T00:00:00.000Z"), "2027-02-15T00:00:00.000Z");
    assert.equal(reset("2027-04-30T23:59:59.999Z"), "2027-05-30T23:59:59.999Z");
  });

  it("crosses the year from December to January", () => {
    assert.equal(reset("2026-12-05T09:00:00.000Z"), "2027-01-05T09:00:00.000Z");
    assert.equal(reset("2026-12-31T18:45:00.000Z"), "2027-01-31T18:45:00.000Z");
    assert.equal(reset("2027-12-20T12:00:00.000Z"), "2028-01-20T12:00:00.000Z");
  });

  it("maps Jan 29/30/31 into a non-leap February to March 1", () => {
    assert.equal(reset("2027-01-28T10:00:00.000Z"), "2027-02-28T10:00:00.000Z");
    for (const day of [29, 30, 31]) {
      assert.equal(reset(`2027-01-${day}T10:00:00.000Z`), "2027-03-01T10:00:00.000Z", `Jan ${day}`);
    }
  });

  it("maps Jan 29 to Feb 29 in a leap year, Jan 30/31 to March 1", () => {
    assert.equal(reset("2028-01-29T07:15:00.000Z"), "2028-02-29T07:15:00.000Z");
    assert.equal(reset("2028-01-30T07:15:00.000Z"), "2028-03-01T07:15:00.000Z");
    assert.equal(reset("2028-01-31T07:15:00.000Z"), "2028-03-01T07:15:00.000Z");
    // Century rules: 2100 is not a leap year, 2000 was.
    assert.equal(reset("2100-01-29T00:00:00.000Z"), "2100-03-01T00:00:00.000Z");
    assert.equal(reset("2000-01-29T00:00:00.000Z"), "2000-02-29T00:00:00.000Z");
  });

  it("maps a 31st into a 30-day month to the 1st of the month after", () => {
    assert.equal(reset("2027-03-31T16:00:00.000Z"), "2027-05-01T16:00:00.000Z");
    assert.equal(reset("2027-05-31T16:00:00.000Z"), "2027-07-01T16:00:00.000Z");
    assert.equal(reset("2027-08-31T16:00:00.000Z"), "2027-10-01T16:00:00.000Z");
    assert.equal(reset("2027-07-31T16:00:00.000Z"), "2027-08-31T16:00:00.000Z");
  });

  it("uses UTC, not the server's local zone", () => {
    // 23:30 on Jan 31 in New York is already Feb 1 in UTC.
    assert.equal(reset("2027-02-01T04:30:00.000Z"), "2027-03-01T04:30:00.000Z");
  });

  it("is never a flat 30 or 25 days", () => {
    const approved = new Date("2027-02-10T00:00:00.000Z");
    const days = (freeCalendarResetAt(approved).getTime() - approved.getTime()) / 86_400_000;
    assert.equal(days, 28);
  });

  it("rejects an invalid date", () => {
    assert.throws(() => freeCalendarResetAt(new Date("nope")), RangeError);
  });
});
