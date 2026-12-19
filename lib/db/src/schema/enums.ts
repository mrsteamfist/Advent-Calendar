import { pgEnum } from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "paid"]);

export const calendarStatusEnum = pgEnum("calendar_status", [
  "draft",
  "published",
]);

/** Server-side AI generation of a calendar's 24 days. */
export const generationStatusEnum = pgEnum("generation_status", [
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
