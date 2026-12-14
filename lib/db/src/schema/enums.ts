import { pgEnum } from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "paid"]);

export const calendarStatusEnum = pgEnum("calendar_status", [
  "draft",
  "published",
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
