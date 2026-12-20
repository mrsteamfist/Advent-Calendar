import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import {
  artModeEnum,
  calendarStatusEnum,
  calendarTypeEnum,
  generationStatusEnum,
} from "./enums";

export type CalendarTheme = {
  name: string;
  colors?: Record<string, string>;
  thumbnailKey?: string;
};

/**
 * A 12- or 24-day calendar. Drafts are editable by the owner; once `status` is
 * `published` the calendar and its days are an immutable snapshot.
 * Soft-deleted rows (`deletedAt` set) must never be served.
 */
export const calendarsTable = pgTable(
  "calendars",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    status: calendarStatusEnum("status").notNull().default("draft"),
    title: text("title").notNull(),
    goal: text("goal").notNull(),
    type: calendarTypeEnum("type").notNull(),
    typeDetail: text("type_detail"),
    artMode: artModeEnum("art_mode"),
    dailyMinutes: integer("daily_minutes"),
    progressiveDifficulty: boolean("progressive_difficulty")
      .notNull()
      .default(false),
    theme: jsonb("theme").$type<CalendarTheme>().notNull(),
    /**
     * How many days the calendar has: 12 or 24, chosen at creation and fixed
     * after. The default keeps calendars made before the choice existed at 24.
     */
    dayCount: integer("day_count").notNull().default(24),
    /**
     * Server-side generation of empty days. New calendars start `generating`;
     * the default covers rows that predate server-side generation.
     */
    generationStatus: generationStatusEnum("generation_status")
      .notNull()
      .default("complete"),
    /** Why the last generation run left days empty; null otherwise. */
    generationError: text("generation_error"),
    /** Last sign of life from a generation run; a stale one gets resumed. */
    generationHeartbeatAt: timestamp("generation_heartbeat_at", {
      withTimezone: true,
    }),
    /** Day 1 for every viewer (YYYY-MM-DD in `timeZone`). */
    startDate: date("start_date", { mode: "string" }),
    /** IANA zone that defines midnight for day unlocking. */
    timeZone: text("time_zone").notNull().default("UTC"),
    /** Public share secret. Set on publish, cleared on delete. */
    shareToken: text("share_token").unique(),
    /**
     * When the owner approved Day 1: the moment the calendar became theirs
     * (and was charged). Null only for an uncommitted Day 1 preview, and for
     * rows made before approval existed (see lib/committed.ts for how those
     * are classified).
     */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("calendars_owner_idx").on(table.ownerId),
    check("calendars_day_count_allowed", sql`${table.dayCount} in (12, 24)`),
  ],
);

export type Calendar = typeof calendarsTable.$inferSelect;
export type InsertCalendar = typeof calendarsTable.$inferInsert;
