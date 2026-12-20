import { index, json, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

/**
 * Retained legacy Express session table schema. Clerk owns active auth
 * sessions now; keep the existing table and columns intact for stored data.
 */
export const sessionsTable = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: json("sess").notNull(),
    expire: timestamp("expire", { precision: 6 }).notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);
