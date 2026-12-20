/**
 * The free calendar allowance (owner decision, 2026-12-20): one free
 * calendar per month. The next one unlocks one calendar month after Day 1
 * was approved (lib/freeMonth.ts), whether the calendar has 12 or 24 days.
 *
 * Lifecycle, one `free_calendar_usages` row per free calendar:
 * 1. Approving Day 1 reserves the free calendar (`approvedAt`, no
 *    `resetAt`: pending) in the transaction that commits the calendar.
 * 2. While a free calendar is pending (still generating, or failed and not
 *    yet finished) the account can't get another free calendar. It can
 *    finish that same calendar (POST /calendars/:id/generate), never
 *    restart it.
 * 3. The transaction that marks full generation complete computes
 *    `resetAt` from `approvedAt` and stores it (finalizeFreeUsage).
 * 4. Rows are never deleted or cleared. Deleting a calendar keeps its row;
 *    deleting one that never finished stores its reset date then, from the
 *    same approval time, so the account isn't locked out forever by a
 *    calendar that can no longer finish.
 *
 * Older accounts (before this table): their latest counted calendar in
 * `generation_events` whose calendar is committed (lib/committed.ts) is read
 * as if approved at that event's time, under the same monthly rule. Nothing
 * is written for them. Abandoned old previews never count.
 *
 * Paid extra calendars (docs/billing-stripe.md), only while billing is on:
 * spent at approval when the free calendar isn't available. They write no
 * free usage row, so they never move the free reset date.
 *
 * Every path that checks or spends the allowance runs in a transaction that
 * first takes the account's advisory lock (lockAllowance), so concurrent
 * requests for one account are serialized and can't both pass.
 */
import { and, desc, eq, isNull, max, sql } from "drizzle-orm";
import {
  calendarsTable,
  db,
  freeCalendarUsagesTable,
  generationEventsTable,
  type User,
} from "@workspace/db";
import { billingGateFromEnv } from "./billing/config.ts";
import { availableAllowance, consumeAllowance } from "./billing/service.ts";
import { committedSql } from "./committed.ts";
import { freeCalendarResetAt } from "./freeMonth.ts";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Tx | typeof db;

export type FreeCalendarStatus =
  | { available: true }
  /** A free calendar is still being made (or failed and can be finished). */
  | { available: false; reason: "pending"; calendarId: string }
  | { available: false; reason: "interval"; nextEligibleAt: Date };

/** Hold the account's allowance lock until the transaction ends. */
export async function lockAllowance(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
}

/**
 * Fallback for accounts from before free_calendar_usages: the reset date
 * implied by their latest counted, committed calendar. Read-only.
 */
async function legacyResetAt(
  executor: Executor,
  userId: string,
): Promise<Date | null> {
  const [last] = await executor
    .select({ createdAt: generationEventsTable.createdAt })
    .from(generationEventsTable)
    .leftJoin(calendarsTable, eq(calendarsTable.id, generationEventsTable.calendarId))
    .where(
      and(
        eq(generationEventsTable.userId, userId),
        // An event whose calendar row is gone still counts; one for an
        // abandoned old preview does not.
        sql`(${calendarsTable.id} is null or ${committedSql()})`,
      ),
    )
    .orderBy(desc(generationEventsTable.createdAt))
    .limit(1);
  return last ? freeCalendarResetAt(last.createdAt) : null;
}

/** Whether the account's free calendar is available now, and if not, why. */
export async function freeCalendarStatus(
  executor: Executor,
  user: Pick<User, "id" | "plan">,
  now: Date,
): Promise<FreeCalendarStatus> {
  // The (unused) paid plan flag keeps its old meaning: no free limit.
  if (user.plan === "paid") return { available: true };

  const [pending] = await executor
    .select({ calendarId: freeCalendarUsagesTable.calendarId })
    .from(freeCalendarUsagesTable)
    .where(
      and(
        eq(freeCalendarUsagesTable.userId, user.id),
        isNull(freeCalendarUsagesTable.resetAt),
      ),
    )
    .limit(1);
  if (pending) {
    return { available: false, reason: "pending", calendarId: pending.calendarId };
  }

  const [{ latest }] = await executor
    .select({ latest: max(freeCalendarUsagesTable.resetAt) })
    .from(freeCalendarUsagesTable)
    .where(eq(freeCalendarUsagesTable.userId, user.id));
  const recorded = latest ? new Date(latest) : null;
  const legacy = await legacyResetAt(executor, user.id);
  const next =
    recorded && legacy
      ? new Date(Math.max(recorded.getTime(), legacy.getTime()))
      : (recorded ?? legacy);
  if (next && now < next) {
    return { available: false, reason: "interval", nextEligibleAt: next };
  }
  return { available: true };
}

/**
 * Paid extra calendars count only while billing is on (never in a
 * published deployment, see billing/config.ts).
 */
function paidCalendarsOn(): boolean {
  return billingGateFromEnv(process.env).enabled;
}

/** Whether a paid extra calendar is ready to use now. */
export async function hasPaidCalendar(
  executor: Executor,
  userId: string,
  now: Date,
): Promise<boolean> {
  if (!paidCalendarsOn()) return false;
  return (await availableAllowance(executor, userId, now)).available > 0;
}

/**
 * Whether the account may start (or redo) a Day 1 preview: only if
 * approving it could be paid for. Nothing is spent.
 */
export async function canStartCalendar(
  executor: Executor,
  user: Pick<User, "id" | "plan">,
  now: Date,
): Promise<{ ok: true } | { ok: false; free: Exclude<FreeCalendarStatus, { available: true }> }> {
  const free = await freeCalendarStatus(executor, user, now);
  if (free.available) return { ok: true };
  if (await hasPaidCalendar(executor, user.id, now)) return { ok: true };
  return { ok: false, free };
}

export type ApprovalCharge =
  | { ok: true; source: "free" | "paid" }
  | { ok: false; free: Exclude<FreeCalendarStatus, { available: true }> };

/**
 * Charge the approval of `calendarId`'s Day 1, exactly once: the free
 * calendar if available (reserved as pending), else one paid extra
 * calendar. Call with the allowance lock held, in the transaction that
 * commits the calendar; if it rolls back, nothing is charged.
 */
export async function chargeApproval(
  tx: Tx,
  user: Pick<User, "id" | "plan">,
  calendarId: string,
  now: Date,
): Promise<ApprovalCharge> {
  const free = await freeCalendarStatus(tx, user, now);
  if (free.available) {
    await tx
      .insert(freeCalendarUsagesTable)
      .values({ userId: user.id, calendarId, approvedAt: now });
    return { ok: true, source: "free" };
  }
  if (
    paidCalendarsOn() &&
    (await consumeAllowance(tx, { userId: user.id, calendarId, now }))
  ) {
    return { ok: true, source: "paid" };
  }
  return { ok: false, free };
}

/**
 * Store the next free date for `calendarId`'s free calendar, from its
 * approval time, if it is still pending. Idempotent: a repeat (a replayed
 * or duplicate finish) changes nothing. No-op for paid or older calendars.
 */
export async function finalizeFreeUsage(
  tx: Tx,
  calendarId: string,
  finalizedAt: Date,
  by: "completed" | "deleted_unfinished",
): Promise<void> {
  const [usage] = await tx
    .select()
    .from(freeCalendarUsagesTable)
    .where(
      and(
        eq(freeCalendarUsagesTable.calendarId, calendarId),
        isNull(freeCalendarUsagesTable.resetAt),
      ),
    )
    .for("update");
  if (!usage) return;
  await tx
    .update(freeCalendarUsagesTable)
    .set({
      resetAt: freeCalendarResetAt(usage.approvedAt),
      finalizedAt,
      finalizedBy: by,
    })
    .where(
      and(
        eq(freeCalendarUsagesTable.id, usage.id),
        isNull(freeCalendarUsagesTable.resetAt),
      ),
    );
}
