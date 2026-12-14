import { index, json, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

/**
 * Express session store (connect-pg-simple layout). Do not rename columns:
 * the session store reads them directly.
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
