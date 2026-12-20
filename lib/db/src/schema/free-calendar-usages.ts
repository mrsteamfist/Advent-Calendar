import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * One row per free calendar: the durable record of the free monthly
 * allowance (docs/advent-calendar-product-design.md "Free calendar").
 *
 * Reserved when the owner approves Day 1 (`approvedAt`, `resetAt` null:
 * pending). `resetAt`, one calendar month after `approvedAt`, is computed and
 * stored only in the transaction that finishes the calendar's full
 * generation. A pending row blocks another free calendar. Rows are never
 * deleted or cleared, so deleting a calendar never gives the allowance back.
 * `calendarId` deliberately has no foreign key, like generation_events.
 * Paid extra calendars (calendar_allowances) never write here.
 */
export const freeCalendarUsagesTable = pgTable(
  "free_calendar_usages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id").notNull().unique(),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    /** When the account's next free calendar unlocks; null while pending. */
    resetAt: timestamp("reset_at", { withTimezone: true }),
    /** When resetAt was set: generation finished (or the calendar was deleted unfinished). */
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    /** "completed" or "deleted_unfinished". */
    finalizedBy: text("finalized_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("free_calendar_usages_user_idx").on(table.userId)],
);

export type FreeCalendarUsage = typeof freeCalendarUsagesTable.$inferSelect;
