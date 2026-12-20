/**
 * Day 1 previews (owner decision, 2026-12-20: no drafts). A preview is
 * internal, short-lived state behind the create page: it is never listed,
 * never charged and never a calendar. Approving its Day 1 is the one moment
 * a calendar becomes the owner's: in one transaction, under the account's
 * allowance lock, it charges the free (or a paid extra) calendar once,
 * keeps that exact Day 1 and queues the remaining days. After that, Day 1
 * can't be replaced and the calendar can't be restarted (lib/committed.ts).
 */
import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  ApprovePreviewBody,
  ApprovePreviewParams,
  ApprovePreviewResponse,
  CreatePreviewBody,
  CreatePreviewResponse,
  GetPreviewParams,
  GetPreviewResponse,
  RetryPreviewResponse,
} from "@workspace/api-zod";
import { calendarDaysTable, calendarsTable, db } from "@workspace/db";
import {
  canStartCalendar,
  chargeApproval,
  lockAllowance,
} from "../lib/allowance.ts";
import { requireAuth } from "../lib/clerkAuth";
import { startCalendarGeneration } from "../lib/calendarGeneration";
import { PREVIEW_TTL_MS } from "../lib/committed.ts";
import { parseOrReject, sendError } from "../lib/http";
import { DEFAULT_DAY_COUNT, dayNumbers } from "../lib/rules.ts";
import { canReplaceDay1, dayHasContent } from "../lib/serialize";
import {
  deleteDayImage,
  enforceModeration,
  loadDetailWhere,
  ownedCalendar,
  ownedPreview,
  ownedRow,
  sendBusy,
  sendFreeBlocked,
} from "./calendarShared";

const router: IRouter = Router();
router.use("/previews", requireAuth);

const APPROVED_MESSAGE =
  "This Day 1 was already approved, so it’s your calendar now. Open it from your calendars.";

function sendApproved(res: Parameters<typeof sendError>[0]) {
  sendError(res, 409, "preview_approved", APPROVED_MESSAGE);
}

/** Why a preview id didn't resolve to a live preview: approved, or gone. */
async function previewMiss(id: string, ownerId: string) {
  const [committed] = await db
    .select({ id: calendarsTable.id })
    .from(calendarsTable)
    .where(ownedCalendar(id, ownerId));
  return committed ? ("approved" as const) : ("not_found" as const);
}

router.post("/previews", async (req, res) => {
  const body = parseOrReject(res, CreatePreviewBody, req.body);
  if (!body) return;
  const user = req.dbUser!;

  const allowed = await enforceModeration(res, [
    body.title,
    body.goal,
    body.typeDetail,
    body.theme.name,
  ]);
  if (!allowed) return;

  const result = await db.transaction(async (tx) => {
    await lockAllowance(tx, user.id);
    const now = new Date();
    // Only start a preview that could be approved; nothing is spent here.
    const check = await canStartCalendar(tx, user, now);
    if (!check.ok) return check;

    const [calendar] = await tx
      .insert(calendarsTable)
      .values({
        ownerId: user.id,
        title: body.title,
        goal: body.goal,
        type: body.type,
        typeDetail: body.typeDetail ?? null,
        artMode: body.type === "art" ? (body.artMode ?? "image") : null,
        dailyMinutes: body.dailyMinutes ?? null,
        progressiveDifficulty: body.progressiveDifficulty ?? false,
        theme: body.theme,
        dayCount: body.dayCount ?? DEFAULT_DAY_COUNT,
        generationStatus: "previewing",
        generationHeartbeatAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await tx.insert(calendarDaysTable).values(
      dayNumbers(calendar.dayCount).map((dayNumber) => ({
        calendarId: calendar.id,
        dayNumber,
      })),
    );
    return {
      ok: true as const,
      detail: await loadDetailWhere(tx, ownedPreview(calendar.id, user.id, now)),
    };
  });

  if (!result.ok) {
    sendFreeBlocked(res, result.free);
    return;
  }
  // Write Day 1 in the background; the create page polls GET /previews/:id.
  if (result.detail) startCalendarGeneration(result.detail.id);
  res.status(201).json(CreatePreviewResponse.parse(result.detail));
});

router.get("/previews/:previewId", async (req, res) => {
  const params = parseOrReject(res, GetPreviewParams, req.params);
  if (!params) return;
  const ownerId = req.dbUser!.id;
  const detail = await loadDetailWhere(
    db,
    ownedPreview(params.previewId, ownerId, new Date()),
  );
  if (detail) {
    res.json(GetPreviewResponse.parse(detail));
    return;
  }
  if ((await previewMiss(params.previewId, ownerId)) === "approved") {
    sendApproved(res);
    return;
  }
  sendError(res, 404, "not_found", "This preview has expired or doesn’t exist. Start a new calendar.");
});

router.delete("/previews/:previewId", async (req, res) => {
  const params = parseOrReject(res, GetPreviewParams, req.params);
  if (!params) return;
  const ownerId = req.dbUser!.id;
  const now = new Date();
  // Soft delete, like calendars: nothing is ever charged for a preview.
  const gone = await db
    .update(calendarsTable)
    .set({ deletedAt: now, updatedAt: now })
    .where(ownedPreview(params.previewId, ownerId, now))
    .returning({ id: calendarsTable.id });
  if (gone.length) {
    res.status(204).end();
    return;
  }
  if ((await previewMiss(params.previewId, ownerId)) === "approved") {
    sendApproved(res);
    return;
  }
  sendError(res, 404, "not_found", "Preview not found.");
});

/** A different Day 1, only before approval. */
router.post("/previews/:previewId/retry", async (req, res) => {
  const params = parseOrReject(res, GetPreviewParams, req.params);
  if (!params) return;
  const user = req.dbUser!;

  const outcome = await db.transaction(async (tx) => {
    await lockAllowance(tx, user.id);
    const now = new Date();
    const [preview] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedPreview(params.previewId, user.id, now))
      .for("update");
    if (!preview) return { kind: "miss" } as const;
    if (preview.generationStatus === "previewing") {
      return { kind: "busy" } as const;
    }
    const days = await tx
      .select()
      .from(calendarDaysTable)
      .where(eq(calendarDaysTable.calendarId, preview.id));
    // Belt and braces: a preview never has days past Day 1.
    if (!canReplaceDay1(preview.generationStatus, days)) return { kind: "miss" } as const;
    const check = await canStartCalendar(tx, user, now);
    if (!check.ok) return { kind: "blocked", free: check.free } as const;

    await tx
      .update(calendarDaysTable)
      .set({ title: null, body: null, content: {}, imageKey: null })
      .where(
        and(
          eq(calendarDaysTable.calendarId, preview.id),
          eq(calendarDaysTable.dayNumber, 1),
        ),
      );
    await deleteDayImage(tx, preview.id, 1);
    await tx
      .update(calendarsTable)
      .set({
        generationStatus: "previewing",
        generationError: null,
        generationHeartbeatAt: now,
        updatedAt: now,
      })
      .where(eq(calendarsTable.id, preview.id));
    return {
      kind: "started",
      detail: await loadDetailWhere(tx, ownedPreview(preview.id, user.id, now)),
    } as const;
  });

  if (outcome.kind === "miss") {
    if ((await previewMiss(params.previewId, user.id)) === "approved") {
      sendError(
        res,
        409,
        "preview_approved",
        "Day 1 was already approved, so it can’t be replaced and the calendar can’t be restarted.",
      );
    } else {
      sendError(res, 404, "not_found", "This preview has expired or doesn’t exist. Start a new calendar.");
    }
  } else if (outcome.kind === "busy") {
    sendBusy(res, "previewing");
  } else if (outcome.kind === "blocked") {
    sendFreeBlocked(res, outcome.free);
  } else {
    startCalendarGeneration(outcome.detail!.id);
    res.status(202).json(RetryPreviewResponse.parse(outcome.detail));
  }
});

/** Approve Day 1: commit, charge once, keep Day 1, write the rest. */
router.post("/previews/:previewId/approve", async (req, res) => {
  const params = parseOrReject(res, ApprovePreviewParams, req.params);
  if (!params) return;
  const body = parseOrReject(res, ApprovePreviewBody, req.body);
  if (!body) return;
  const user = req.dbUser!;
  const version = new Date(body.previewVersion).getTime();

  const outcome = await db.transaction(async (tx) => {
    await lockAllowance(tx, user.id);
    const now = new Date();
    const [row] = await tx
      .select()
      .from(calendarsTable)
      .where(ownedRow(params.previewId, user.id))
      .for("update");
    if (!row) return { kind: "problem", problem: "not_found" } as const;

    // A repeat of an approval that already happened (double click, a retry
    // after a lost response): the same calendar, never a second charge.
    const [committed] = await tx
      .select({ id: calendarsTable.id })
      .from(calendarsTable)
      .where(ownedCalendar(row.id, user.id));
    if (committed) {
      if (row.approvedAt) {
        return { kind: "again", detail: await loadDetailWhere(tx, ownedCalendar(row.id, user.id)) } as const;
      }
      return { kind: "problem", problem: "not_found" } as const;
    }
    if (now.getTime() - row.updatedAt.getTime() >= PREVIEW_TTL_MS) {
      return { kind: "problem", problem: "expired" } as const;
    }
    if (row.generationStatus === "previewing") return { kind: "busy" } as const;
    const days = await tx
      .select()
      .from(calendarDaysTable)
      .where(eq(calendarDaysTable.calendarId, row.id));
    const day1 = days.find((d) => d.dayNumber === 1);
    if (
      row.generationStatus !== "preview_ready" ||
      !day1 ||
      !dayHasContent(day1) ||
      days.some((d) => d.dayNumber > 1 && dayHasContent(d))
    ) {
      return { kind: "problem", problem: "not_ready" } as const;
    }
    // The owner approves the Day 1 they saw, not one written since.
    if (row.updatedAt.getTime() !== version) return { kind: "problem", problem: "changed" } as const;

    const charge = await chargeApproval(tx, user, row.id, now);
    if (!charge.ok) return { kind: "blocked", free: charge.free } as const;
    await tx
      .update(calendarsTable)
      .set({
        approvedAt: now,
        generationStatus: "generating",
        generationError: null,
        generationHeartbeatAt: now,
        updatedAt: now,
      })
      .where(eq(calendarsTable.id, row.id));
    return { kind: "approved", detail: await loadDetailWhere(tx, ownedCalendar(row.id, user.id)) } as const;
  });

  if (outcome.kind === "again") {
    res.status(200).json(ApprovePreviewResponse.parse(outcome.detail));
  } else if (outcome.kind === "approved") {
    startCalendarGeneration(outcome.detail!.id);
    res.status(201).json(ApprovePreviewResponse.parse(outcome.detail));
  } else if (outcome.kind === "busy") {
    sendBusy(res, "previewing");
  } else if (outcome.kind === "blocked") {
    sendFreeBlocked(res, outcome.free);
  } else if (outcome.problem === "expired") {
    sendError(res, 410, "preview_expired", "This preview has expired. Start a new calendar.");
  } else if (outcome.problem === "not_ready") {
    sendError(res, 409, "preview_not_ready", "Day 1 isn’t ready to approve. Try a different Day 1.");
  } else if (outcome.problem === "changed") {
    sendError(res, 409, "preview_changed", "Day 1 changed since you looked at it. Check the new Day 1, then approve it.");
  } else {
    sendError(res, 404, "not_found", "Preview not found.");
  }
});

export default router;
