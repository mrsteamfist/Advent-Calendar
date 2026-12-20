/**
 * Schema migration check for "approve Day 1 commits the calendar" (2026-12-20),
 * on a disposable in-memory Postgres (PGlite), never a real database.
 *
 * Builds the schema as it was before (no calendars.approved_at, no
 * free_calendar_usages), fills it with older-style rows, then applies the
 * diff drizzle-kit computes to today's schema (what `db push` would run) and
 * checks that it is purely additive and leaves every existing row as it was.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

type Snapshot = { tables: Record<string, { columns: Record<string, unknown> }> };

async function snapshots() {
  const { generateDrizzleJson } = await import("drizzle-kit/api");
  const schema = await import("@workspace/db/schema");
  const current = generateDrizzleJson(schema as Record<string, unknown>);
  const before = structuredClone(current) as unknown as Snapshot;
  delete before.tables["public.free_calendar_usages"];
  delete before.tables["public.calendars"].columns["approved_at"];
  return { before, current };
}

describe("migration to approval-based calendars", () => {
  it("is additive and keeps every existing record", async () => {
    const { generateMigration } = await import("drizzle-kit/api");
    const { before, current } = await snapshots();
    const db = await PGlite.create();
    try {
      // An empty database brought to the old schema.
      const { generateDrizzleJson } = await import("drizzle-kit/api");
      for (const statement of await generateMigration(generateDrizzleJson({}), before as never)) {
        await db.exec(statement);
      }

      // Older-style data: a published calendar, an abandoned draft, a
      // failed run, and the 25-day era's counting rows.
      await db.exec(`
        insert into users (id) values ('old-user');
        insert into calendars (id, owner_id, title, goal, type, theme, day_count, status, generation_status, start_date, share_token, published_at)
          values ('00000000-0000-0000-0000-000000000001', 'old-user', 'Shared', 'g', 'challenge', '{"name":"Pine"}', 12, 'published', 'complete', '2026-12-01', 'old-token', now());
        insert into calendars (id, owner_id, title, goal, type, theme, day_count, generation_status)
          values ('00000000-0000-0000-0000-000000000002', 'old-user', 'Draft', 'g', 'challenge', '{"name":"Pine"}', 24, 'preview_ready');
        insert into calendars (id, owner_id, title, goal, type, theme, day_count, generation_status, generation_error)
          values ('00000000-0000-0000-0000-000000000003', 'old-user', 'Failed', 'g', 'challenge', '{"name":"Pine"}', 24, 'failed', 'Days not written: 4.');
        insert into calendar_days (calendar_id, day_number, title) values ('00000000-0000-0000-0000-000000000001', 1, 'Day one');
        insert into generation_events (user_id, calendar_id, created_at)
          values ('old-user', '00000000-0000-0000-0000-000000000001', '2026-11-25T10:00:00Z'),
                 ('old-user', '00000000-0000-0000-0000-000000000002', '2026-12-10T10:00:00Z');
      `);
      const dump = async () => ({
        calendars: (await db.query("select id, owner_id, title, status, generation_status, generation_error, share_token, updated_at from calendars order by id")).rows,
        days: (await db.query("select * from calendar_days order by calendar_id, day_number")).rows,
        events: (await db.query("select user_id, calendar_id, created_at from generation_events order by created_at")).rows,
        users: (await db.query("select * from users")).rows,
      });
      const beforeRows = await dump();

      const statements = await generateMigration(before as never, current);
      assert.ok(statements.length > 0, "there is something to apply");
      for (const statement of statements) {
        // (A foreign key's "ON DELETE cascade" is a rule, not a deletion.)
        const plain = statement.replace(/ON (DELETE|UPDATE) (cascade|no action|set null|restrict)/gi, "");
        assert.doesNotMatch(plain, /\bDROP\b|\bRENAME\b|ALTER COLUMN|SET DATA TYPE|TRUNCATE|\bDELETE\b|\bUPDATE\b/i, statement);
        assert.match(statement, /^(CREATE TABLE|ALTER TABLE "\w+" ADD (COLUMN|CONSTRAINT)|CREATE (UNIQUE )?INDEX)/, statement);
      }
      assert.ok(statements.some((s) => /ADD COLUMN "approved_at" timestamp with time zone;?$/.test(s.trim())), "approved_at is nullable with no default");
      for (const statement of statements) await db.exec(statement);

      assert.deepEqual(await dump(), beforeRows, "no existing row changed");
      const { rows } = await db.query<{ n: number }>("select count(*)::int as n from calendars where approved_at is not null");
      assert.equal(rows[0].n, 0, "nothing is backfilled");
      const usages = await db.query<{ n: number }>("select count(*)::int as n from free_calendar_usages");
      assert.equal(usages.rows[0].n, 0);

      // Applying today's diff again finds nothing to do.
      assert.deepEqual(await generateMigration(current, current), []);
    } finally {
      await db.close();
    }
  });
});
