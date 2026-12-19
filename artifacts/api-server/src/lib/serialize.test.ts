import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Calendar, CalendarDay } from "@workspace/db";
import { inPreviewStage, toShared } from "./serialize.ts";

const calendar = {
  id: "c1",
  ownerId: "u1",
  status: "published",
  title: "Tiny Italian",
  goal: "Learn Italian",
  type: "mini_lesson",
  typeDetail: null,
  artMode: null,
  dailyMinutes: null,
  progressiveDifficulty: false,
  theme: { name: "Pine & paper" },
  dayCount: 24,
  generationStatus: "complete",
  generationError: null,
  generationHeartbeatAt: null,
  startDate: "2026-12-01",
  timeZone: "America/New_York",
  shareToken: "tok",
  publishedAt: new Date(),
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} satisfies Calendar;

const days: CalendarDay[] = Array.from({ length: 24 }, (_, i) => ({
  calendarId: "c1",
  dayNumber: i + 1,
  title: `Day ${i + 1}`,
  body: `Secret lesson ${i + 1}`,
  imageKey: `img/${i + 1}.png`,
  content: { answer: `secret ${i + 1}` },
}));

describe("toShared", () => {
  it("never includes content for locked days", () => {
    // Dec 13 in New York: days 1-13 open.
    const shared = toShared(calendar, days, new Date("2026-12-13T17:00:00Z"));
    assert.equal(shared.unlockedDays, 13);
    assert.equal(shared.days.length, 24);
    for (const d of shared.days) {
      if (d.dayNumber <= 13) {
        assert.equal(d.state, "open");
        assert.equal(d.body, `Secret lesson ${d.dayNumber}`);
      } else {
        assert.deepEqual(
          {
            state: d.state,
            title: d.title,
            body: d.body,
            imageKey: d.imageKey,
            content: d.content,
          },
          {
            state: "locked",
            title: null,
            body: null,
            imageKey: null,
            content: null,
          },
        );
      }
    }
    const json = JSON.stringify(shared);
    assert.ok(!json.includes("Secret lesson 14"));
    assert.ok(!json.includes("secret 24"));
  });

  it("does not expose owner or share fields", () => {
    const shared = toShared(calendar, days, new Date("2026-12-13T17:00:00Z"));
    assert.ok(!("ownerId" in shared));
    assert.ok(!("shareToken" in shared));
    assert.ok(!("id" in shared));
  });
});

describe("inPreviewStage", () => {
  const empty: CalendarDay[] = days.map((d) => ({
    ...d,
    title: null,
    body: null,
    imageKey: null,
    content: {},
  }));

  it("is true for an empty calendar and for one with only Day 1", () => {
    assert.equal(inPreviewStage(empty), true);
    assert.equal(
      inPreviewStage(empty.map((d) => (d.dayNumber === 1 ? days[0] : d))),
      true,
    );
  });

  it("is false once any other day has content", () => {
    assert.equal(inPreviewStage(days), false);
    assert.equal(
      inPreviewStage(
        empty.map((d) => (d.dayNumber === 24 ? { ...d, content: { a: "b" } } : d)),
      ),
      false,
    );
  });
});

describe("toShared for a 12-day calendar", () => {
  const twelve = { ...calendar, dayCount: 12 };

  it("lists exactly 12 days and never opens more", () => {
    // Started long ago: everything is open, but only 12 days exist.
    const shared = toShared(
      { ...twelve, startDate: "2026-01-01" },
      days.slice(0, 12),
      new Date("2026-12-13T17:00:00Z"),
    );
    assert.equal(shared.dayCount, 12);
    assert.equal(shared.days.length, 12);
    assert.equal(shared.unlockedDays, 12);
    assert.deepEqual(
      shared.days.map((d) => d.dayNumber),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    );
  });

  it("ignores stray rows beyond the calendar's length", () => {
    const shared = toShared(
      { ...twelve, startDate: "2026-01-01" },
      days,
      new Date("2026-12-13T17:00:00Z"),
    );
    assert.equal(shared.days.length, 12);
    assert.ok(!JSON.stringify(shared).includes("Secret lesson 13"));
  });
});
