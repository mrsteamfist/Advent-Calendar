import type { Calendar, CalendarDay } from "@workspace/db";
import { dayNumbers, unlockedDayCount } from "./rules.ts";

export function toSummary(c: Calendar, now: Date) {
  return {
    id: c.id,
    title: c.title,
    goal: c.goal,
    type: c.type,
    status: c.status,
    dayCount: c.dayCount,
    generationStatus: c.generationStatus,
    generationError: c.generationError,
    theme: c.theme,
    startDate: c.startDate,
    timeZone: c.timeZone,
    shareToken: c.shareToken,
    unlockedDays:
      c.status === "published"
        ? unlockedDayCount(c.startDate, c.timeZone, now, c.dayCount)
        : 0,
    createdAt: c.createdAt,
  };
}

/** Owner view: every day's content, regardless of lock state. */
export function toDetail(c: Calendar, days: CalendarDay[], now: Date) {
  return {
    ...toSummary(c, now),
    typeDetail: c.typeDetail,
    artMode: c.artMode,
    dailyMinutes: c.dailyMinutes,
    progressiveDifficulty: c.progressiveDifficulty,
    publishedAt: c.publishedAt,
    days: [...days]
      .sort((a, b) => a.dayNumber - b.dayNumber)
      .map((d) => ({
        dayNumber: d.dayNumber,
        title: d.title,
        body: d.body,
        imageKey: d.imageKey,
        content: d.content,
      })),
  };
}

/**
 * Public view. Locked days carry no content: the share link is public, so
 * anything sent here can be read by anyone holding it.
 */
export function toShared(
  c: Calendar & { startDate: string },
  days: CalendarDay[],
  now: Date,
) {
  const unlocked = unlockedDayCount(c.startDate, c.timeZone, now, c.dayCount);
  const byNumber = new Map(days.map((d) => [d.dayNumber, d]));
  return {
    title: c.title,
    goal: c.goal,
    type: c.type,
    artMode: c.artMode,
    dayCount: c.dayCount,
    theme: c.theme,
    startDate: c.startDate,
    timeZone: c.timeZone,
    unlockedDays: unlocked,
    days: dayNumbers(c.dayCount).map((dayNumber) => {
      const d = byNumber.get(dayNumber);
      const open = dayNumber <= unlocked;
      return {
        dayNumber,
        state: open ? ("open" as const) : ("locked" as const),
        title: open ? (d?.title ?? null) : null,
        body: open ? (d?.body ?? null) : null,
        imageKey: open ? (d?.imageKey ?? null) : null,
        content: open ? (d?.content ?? {}) : null,
      };
    }),
  };
}

/**
 * Still at the preview stage: no day but Day 1 has content, so Day 1 can be
 * replaced with a new preview without losing anything else.
 */
export function inPreviewStage(days: CalendarDay[]): boolean {
  return days.every((d) => d.dayNumber === 1 || !dayHasContent(d));
}

export function dayHasContent(d: CalendarDay): boolean {
  return Boolean(
    d.title?.trim() ||
    d.body?.trim() ||
    d.imageKey ||
    Object.keys(d.content ?? {}).length,
  );
}
