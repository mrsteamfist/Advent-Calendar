import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_PLAN_LIMITS,
  CALENDAR_LENGTHS,
  DEFAULT_DAY_COUNT,
  dayNumbers,
  isCalendarLength,
  ONE_CALENDAR_PLAN_LIMITS,
  checkCreateEligibility,
  localDate,
  newShareToken,
  nextEligibleGenerationAt,
  PRODUCT_DESIGN_PLAN_LIMITS,
  unlockedDayCount,
} from "./rules.ts";

const now = new Date("2026-12-13T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe("checkCreateEligibility with the design limits", () => {
  const limits = PRODUCT_DESIGN_PLAN_LIMITS;

  it("allows a new free user", () => {
    assert.deepEqual(
      checkCreateEligibility({
        plan: "free",
        activeOwnedCount: 0,
        lastGenerationAt: null,
        now,
        limits,
      }),
      { ok: true },
    );
  });

  it("blocks a free user inside the 25-day window even after deleting", () => {
    const r = checkCreateEligibility({
      plan: "free",
      activeOwnedCount: 0,
      lastGenerationAt: daysAgo(10),
      now,
      limits,
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.reason, "generation_interval");
      assert.equal(r.nextEligibleAt?.toISOString(), "2026-12-28T12:00:00.000Z");
    }
  });

  it("blocks a free user who still owns a calendar after 25 days", () => {
    assert.deepEqual(
      checkCreateEligibility({
        plan: "free",
        activeOwnedCount: 1,
        lastGenerationAt: daysAgo(30),
        now,
        limits,
      }),
      { ok: false, reason: "free_calendar_limit" },
    );
  });

  it("allows a free user after 25 days with no active calendar", () => {
    assert.deepEqual(
      checkCreateEligibility({
        plan: "free",
        activeOwnedCount: 0,
        lastGenerationAt: daysAgo(25),
        now,
        limits,
      }),
      { ok: true },
    );
  });

  it("does not limit paid users", () => {
    assert.deepEqual(
      checkCreateEligibility({
        plan: "paid",
        activeOwnedCount: 5,
        lastGenerationAt: daysAgo(0),
        now,
        limits,
      }),
      { ok: true },
    );
  });
});

describe("checkCreateEligibility with the active limits", () => {
  // Off for testing; restore ONE_CALENDAR_PLAN_LIMITS before launch.
  it("does not cap calendars while testing", () => {
    for (const plan of ["free", "paid"] as const) {
      assert.deepEqual(ACTIVE_PLAN_LIMITS[plan], {
        ownedCalendars: null,
        generationIntervalDays: null,
      });
      assert.deepEqual(
        checkCreateEligibility({
          plan,
          activeOwnedCount: 50,
          lastGenerationAt: daysAgo(0),
          now,
        }),
        { ok: true },
      );
    }
  });
});

describe("checkCreateEligibility with the one-calendar limits", () => {
  const limits = ONE_CALENDAR_PLAN_LIMITS;

  it("allows one calendar at a time for every plan, with no interval", () => {
    for (const plan of ["free", "paid"] as const) {
      assert.deepEqual(
        checkCreateEligibility({
          plan,
          activeOwnedCount: 0,
          lastGenerationAt: daysAgo(0),
          now,
          limits,
        }),
        { ok: true },
      );
      assert.deepEqual(
        checkCreateEligibility({
          plan,
          activeOwnedCount: 1,
          lastGenerationAt: daysAgo(0),
          now,
          limits,
        }),
        {
          ok: false,
          reason: plan === "paid" ? "paid_calendar_limit" : "free_calendar_limit",
        },
      );
      assert.equal(
        nextEligibleGenerationAt({
          plan,
          lastGenerationAt: daysAgo(0),
          now,
          limits,
        }),
        null,
      );
    }
  });
});

describe("nextEligibleGenerationAt", () => {
  const limits = PRODUCT_DESIGN_PLAN_LIMITS;

  it("is null for paid users and when already eligible", () => {
    assert.equal(
      nextEligibleGenerationAt({
        plan: "paid",
        lastGenerationAt: daysAgo(1),
        now,
        limits,
      }),
      null,
    );
    assert.equal(
      nextEligibleGenerationAt({
        plan: "free",
        lastGenerationAt: daysAgo(26),
        now,
        limits,
      }),
      null,
    );
  });
});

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
