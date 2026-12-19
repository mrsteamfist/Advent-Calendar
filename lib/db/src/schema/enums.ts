import { pgEnum } from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "paid"]);

export const calendarStatusEnum = pgEnum("calendar_status", [
  "draft",
  "published",
]);

/**
 * Server-side AI generation. A new calendar is `previewing` (Day 1 only),
 * then `preview_ready` until the owner accepts it or asks for another, then
 * `generating` (the remaining days), ending `complete` or `failed`.
 */
export const generationStatusEnum = pgEnum("generation_status", [
  "previewing",
  "preview_ready",
  "generating",
  "complete",
  "failed",
]);

export const calendarTypeEnum = pgEnum("calendar_type", [
  "art",
  "build",
  "prompt",
  "recipe",
  "quiz",
  "challenge",
  "mini_lesson",
]);

export const artModeEnum = pgEnum("art_mode", ["coloring", "image"]);
