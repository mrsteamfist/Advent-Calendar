import {
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { calendarsTable } from "./calendars";

/**
 * Type-specific day fields. Validated per calendar type in the API before
 * saving (recipe: ingredients/steps, quiz: question/answer/explanation, ...).
 */
export type DayContent = Record<string, unknown>;

export const calendarDaysTable = pgTable(
  "calendar_days",
  {
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendarsTable.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    title: text("title"),
    body: text("body"),
    /** Names the current image (bytes live in `day_images`), never raw data. */
    imageKey: text("image_key"),
    content: jsonb("content").$type<DayContent>().notNull().default({}),
  },
  (table) => [
    primaryKey({ columns: [table.calendarId, table.dayNumber] }),
    // 24 is the longest calendar; each calendar only has rows up to its
    // own day_count.
    check(
      "calendar_days_day_number_range",
      sql`${table.dayNumber} between 1 and 24`,
    ),
  ],
);

export type CalendarDay = typeof calendarDaysTable.$inferSelect;
export type InsertCalendarDay = typeof calendarDaysTable.$inferInsert;
