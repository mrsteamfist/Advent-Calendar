import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Tests run against PGlite, which has a single session: they set this to 1.
  ...(process.env.DATABASE_POOL_MAX
    ? { max: Number(process.env.DATABASE_POOL_MAX) }
    : {}),
});
export const db = drizzle(pool, { schema });

export * from "./schema";
