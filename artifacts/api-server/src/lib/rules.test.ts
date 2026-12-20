import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CALENDAR_LENGTHS,
  DEFAULT_DAY_COUNT,
  dayNumbers,
  isCalendarLength,
  localDate,
  newShareToken,
  unlockedDayCount,
} from "./rules.ts";

const now = new Date("2026-12-13T12:00:00Z");

describe("unlockedDayCount", () => {
  it("is 0 without a start date or before it", () => {
    assert.equal(unlockedDayCount(null, "UTC", now, 24), 0);
    assert.equal(unlockedDayCount("2026-12-14", "UTC", now, 24), 0);
  });

  it("opens day 1 on the start date and caps at 24", () => {
    assert.equal(unlockedDayCount("2026-12-13", "UTC", now, 24), 1);
    assert.equal(unlockedDayCount("2026-12-01", "UTC", now, 24), 13);
    assert.equal(unlockedDayCount("2026-01-01", "UTC", now, 24), 24);
  });

  it("caps at a 12-day calendar's length", () => {
    assert.equal(unlockedDayCount("2026-12-02", "UTC", now, 12), 12);
    assert.equal(unlockedDayCount("2026-12-05", "UTC", now, 12), 9);
    assert.equal(unlockedDayCount("2026-01-01", "UTC", now, 12), 12);
    assert.equal(unlockedDayCount("2026-12-14", "UTC", now, 12), 0);
  });

  it("uses the calendar's time zone for midnight", () => {
    // 2026-12-13T12:00Z is already Dec 14 in Auckland, still Dec 13 in LA.
    assert.equal(localDate(now, "Pacific/Auckland"), "2026-12-14");
    assert.equal(unlockedDayCount("2026-12-14", "Pacific/Auckland", now, 24), 1);
    assert.equal(unlockedDayCount("2026-12-14", "America/Los_Angeles", now, 24), 0);
  });

  it("counts whole days across a DST change", () => {
    // US DST ends 2026-11-01.
    const after = new Date("2026-11-02T08:30:00Z"); // 00:30 PST Nov 2
    assert.equal(
      unlockedDayCount("2026-10-31", "America/Los_Angeles", after, 24),
      3,
    );
  });
});

describe("newShareToken", () => {
  it("is url-safe and unique", () => {
    const a = newShareToken();
    assert.match(a, /^[A-Za-z0-9_-]{32}$/);
    assert.notEqual(newShareToken(), a);
  });
});

describe("calendar lengths", () => {
  it("offers 12 or 24 days and defaults to 24", () => {
    assert.deepEqual([...CALENDAR_LENGTHS], [12, 24]);
    assert.equal(DEFAULT_DAY_COUNT, 24);
  });

  it("accepts only the offered lengths", () => {
    assert.equal(isCalendarLength(12), true);
    assert.equal(isCalendarLength(24), true);
    for (const value of [0, 1, 11, 13, 23, 25, 31, "12", null, undefined]) {
      assert.equal(isCalendarLength(value), false, String(value));
    }
  });

  it("numbers the days 1 through the length", () => {
    assert.deepEqual(dayNumbers(12), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.equal(dayNumbers(24).length, 24);
    assert.equal(dayNumbers(24).at(-1), 24);
  });
});
