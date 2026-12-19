import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Calendar, CalendarDay } from "@workspace/db";
import { toShared } from "./serialize.ts";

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
