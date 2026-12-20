/**
 * Which `calendars` rows are real (committed) calendars and which are only
 * an uncommitted Day 1 preview (owner decision, 2026-12-20: no drafts; a
 * calendar becomes the owner's when they approve Day 1).
 *
 * New rows: committed exactly when `approved_at` is set (at approval, in the
 * same transaction that charges the allowance). An uncommitted preview is
 * internal and short-lived: never listed, never shown as a calendar, never
 * charged, and reachable only from the create page that made it, for
 * PREVIEW_TTL_MS after its last change.
 *
 * Rows made before approval existed have no `approved_at`. They are
 * classified read-only (no data is rewritten), from what the old flow left:
 *
 * - published, or generation `generating` / `complete`: committed (the
 *   owner kept Day 1 or the row predates previews).
 * - `previewing` / `preview_ready`: an abandoned preview, never kept:
 *   uncommitted, so it is hidden and never charged.
 * - `failed`: committed if any day after Day 1 has content (the full run
 *   started). Otherwise, if its error is the old preview-failure message
 *   ("Try a different Day 1"), an abandoned preview. Otherwise ambiguous:
 *   it counts as committed only if the old flow recorded it as counted (a
 *   generation_events row or a spent paid allowance), else an abandoned
 *   preview. See docs/advent-calendar-product-design.md "Older records".
 */
import { sql, type SQL } from "drizzle-orm";
import {
  calendarAllowancesTable,
  calendarDaysTable,
  calendarsTable,
  generationEventsTable,
} from "@workspace/db";

/** How long an untouched Day 1 preview can still be approved or shown. */
export const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

/** SQL that is true for a committed calendar row of `calendars`. */
export function committedSql(): SQL {
  const c = calendarsTable;
  const d = calendarDaysTable;
  return sql`(
    ${c.approvedAt} is not null
    or ${c.status} = 'published'
    or ${c.generationStatus} in ('generating', 'complete')
    or (
      ${c.generationStatus} = 'failed'
      and (
        exists (
          select 1 from ${d}
          where ${d.calendarId} = ${c.id}
            and ${d.dayNumber} > 1
            and (
              coalesce(btrim(${d.title}), '') <> ''
              or coalesce(btrim(${d.body}), '') <> ''
              or ${d.imageKey} is not null
              or coalesce(${d.content}, '{}'::jsonb) <> '{}'::jsonb
            )
        )
        or (
          coalesce(${c.generationError}, '') not like '%Try a different Day 1%'
          and (
            exists (select 1 from ${generationEventsTable} where ${generationEventsTable.calendarId} = ${c.id})
            or exists (select 1 from ${calendarAllowancesTable} where ${calendarAllowancesTable.calendarId} = ${c.id})
          )
        )
      )
    )
  )`;
}

/** SQL that is true for an uncommitted preview row that can still be used. */
export function livePreviewSql(now: Date): SQL {
  const cutoff = new Date(now.getTime() - PREVIEW_TTL_MS).toISOString();
  return sql`(not ${committedSql()} and ${calendarsTable.updatedAt} > ${cutoff}::timestamptz)`;
}
