import { integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { calendarsTable } from "./calendars";

/**
 * AI-generated day images, kept in Postgres until object storage exists.
 * `calendar_days.image_key` names the current image; the API serves the bytes.
 */
export const dayImagesTable = pgTable(
  "day_images",
  {
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendarsTable.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    /** Matches `calendar_days.image_key`; changes on every new image. */
    imageKey: text("image_key").notNull(),
    mimeType: text("mime_type").notNull(),
    dataBase64: text("data_base64").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.calendarId, table.dayNumber] })],
);

export type DayImage = typeof dayImagesTable.$inferSelect;
