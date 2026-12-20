import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * One row per counted calendar, written when its owner keeps the Day 1
 * preview (api-server/src/lib/allowance.ts). The free plan's 25-day interval
 * is measured from these rows, not from `calendars`, so deleting a calendar
 * does not erase the timer. `calendarId` deliberately has no foreign key.
 */
export const generationEventsTable = pgTable(
  "generation_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("generation_events_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

export type GenerationEvent = typeof generationEventsTable.$inferSelect;
