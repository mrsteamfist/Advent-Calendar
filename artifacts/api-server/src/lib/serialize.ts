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
    updatedAt: c.updatedAt,
    approvedAt: c.approvedAt,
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
 * Whether "Try a different Day 1" may replace Day 1: only before the owner
 * accepts it. That is while its preview is ready, or after a preview that
 * failed to write Day 1, and never once any other day has content. After
 * acceptance (generating, complete, or a failed run with Day 1 saved) Day 1
 * is never replaced.
 */
export function canReplaceDay1(
  generationStatus: Calendar["generationStatus"],
  days: CalendarDay[],
): boolean {
  if (!days.every((d) => d.dayNumber === 1 || !dayHasContent(d))) return false;
  if (generationStatus === "preview_ready") return true;
  const day1 = days.find((d) => d.dayNumber === 1);
  return generationStatus === "failed" && (!day1 || !dayHasContent(day1));
}

export function dayHasContent(d: CalendarDay): boolean {
  return Boolean(
    d.title?.trim() ||
    d.body?.trim() ||
    d.imageKey ||
    Object.keys(d.content ?? {}).length,
  );
}
