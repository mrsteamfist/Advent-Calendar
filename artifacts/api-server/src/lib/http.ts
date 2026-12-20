import type { Response } from "express";

/** Structural type of a generated (Zod) schema; api-server doesn't depend on zod directly. */
type Schema<T> = {
  safeParse(input: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: { path: PropertyKey[]; message: string }[] };
      };
};

export type ErrorCode =
  | "unauthorized"
  | "not_found"
  | "validation_error"
  | "calendar_published"
  | "incomplete_days"
  | "missing_images"
  | "day_already_written"
  | "free_calendar_limit"
  | "paid_calendar_limit"
  | "generation_interval"
  | "free_calendar_pending"
  | "preview_approved"
  | "preview_changed"
  | "preview_not_ready"
  | "preview_expired"
  | "calendar_approved"
  | "nsfw_blocked"
  | "inappropriate_language"
  | "content_blocked"
  | "moderation_unavailable"
  | "generation_failed"
  | "generation_in_progress"
  | "preview_not_available"
  | "auth_unavailable"
  | "subscription_exists"
  | "billing_unavailable"
  | "internal_error";

export function sendError(
  res: Response,
  status: number,
  error: ErrorCode,
  message: string,
  extra: { nextEligibleAt?: Date } = {},
) {
  res.status(status).json({
    error,
    message,
    ...(extra.nextEligibleAt
      ? { nextEligibleAt: extra.nextEligibleAt.toISOString() }
      : {}),
  });
}

/** Parse `input` with a generated schema, or answer 400 and return null. */
export function parseOrReject<T>(
  res: Response,
  schema: Schema<T>,
  input: unknown,
): T | null {
  const result = schema.safeParse(input);
  if (!result.success) {
    sendError(
      res,
      400,
      "validation_error",
      result.error.issues
        .map((i) => `${i.path.map(String).join(".") || "body"}: ${i.message}`)
        .join("; "),
    );
    return null;
  }
  return result.data;
}
