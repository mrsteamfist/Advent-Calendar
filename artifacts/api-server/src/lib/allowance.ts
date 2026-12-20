/**
 * The free calendar allowance (rules.ts ACTIVE_PLAN_LIMITS): one calendar
 * every 25 days per account, counted from the last calendar it created.
 *
 * A calendar is counted once, when its owner keeps the Day 1 preview and the
 * rest is written (POST /calendars/:id/generate), as one `generation_events`
 * row for that calendar. A preview that fails or is abandoned is never
 * counted; retries find the existing row and are never counted twice; deleting
 * a calendar leaves its row, so the 25 days keep running.
 *
 * Every path that checks or spends the allowance runs in a transaction that
 * first takes the account's advisory lock (lockAllowance), so concurrent
 * requests for one account are serialized and can't both pass.
 */
import { desc, eq, sql } from "drizzle-orm";
import { db, generationEventsTable, type User } from "@workspace/db";
import { nextEligibleGenerationAt } from "./rules.ts";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type AllowanceCheck = { ok: true } | { ok: false; nextEligibleAt: Date };

/** Hold the account's allowance lock until the transaction ends. */
export async function lockAllowance(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
}

/** When the account's last counted calendar was created, if ever. */
export async function lastCountedCreationAt(
  tx: Tx | typeof db,
  userId: string,
): Promise<Date | null> {
  const [last] = await tx
    .select({ createdAt: generationEventsTable.createdAt })
    .from(generationEventsTable)
    .where(eq(generationEventsTable.userId, userId))
    .orderBy(desc(generationEventsTable.createdAt))
    .limit(1);
  return last?.createdAt ?? null;
}

async function isCounted(tx: Tx, calendarId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: generationEventsTable.id })
    .from(generationEventsTable)
    .where(eq(generationEventsTable.calendarId, calendarId))
    .limit(1);
  return Boolean(row);
}

/**
 * Whether work on `calendarId` may go ahead: yes if it is already counted,
 * otherwise only if the account may create a calendar now. Call with the
 * allowance lock held.
 */
export async function checkCalendarAllowance(
  tx: Tx,
  user: Pick<User, "id" | "plan">,
  calendarId: string,
  now: Date,
): Promise<AllowanceCheck> {
  if (await isCounted(tx, calendarId)) return { ok: true };
  return checkInterval(tx, user, now);
}

async function checkInterval(
  tx: Tx,
  user: Pick<User, "id" | "plan">,
  now: Date,
): Promise<AllowanceCheck> {
  const nextEligibleAt = nextEligibleGenerationAt({
    plan: user.plan,
    lastGenerationAt: await lastCountedCreationAt(tx, user.id),
    now,
  });
  return nextEligibleAt ? { ok: false, nextEligibleAt } : { ok: true };
}

/**
 * Count `calendarId` against the allowance unless it already is. Call with
 * the allowance lock held, in the transaction that starts the work.
 */
export async function spendCalendarAllowance(
  tx: Tx,
  user: Pick<User, "id" | "plan">,
  calendarId: string,
  now: Date,
): Promise<AllowanceCheck> {
  if (await isCounted(tx, calendarId)) return { ok: true };
  const check = await checkInterval(tx, user, now);
  if (!check.ok) return check;
  await tx
    .insert(generationEventsTable)
    .values({ userId: user.id, calendarId, createdAt: now });
  return { ok: true };
}
