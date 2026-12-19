/**
 * What each calendar type's day must contain, from the "Current prototype
 * calendar types" section of docs/advent-calendar-product-design.md. The
 * generator rejects (and retries) AI output that leaves these out, so a day
 * is never saved as text that doesn't match its type.
 */
import type { Calendar } from "@workspace/db";

type CalendarType = Calendar["type"];

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function hasList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.some((item) => typeof item === "string" && item.trim().length > 0)
  );
}

/** Human names for the fields, used in error messages. */
const FIELD_LABELS: Record<string, string> = {
  ingredients: "ingredients",
  steps: "steps",
  question: "a question",
  answer: "an answer",
  "steps|completionCue": "steps or a completion cue",
  example: "an example",
  artPrompt: "an art description",
  referenceDescription: "a build reference description",
};

/**
 * Fields the type requires that `content` is missing, as keys of FIELD_LABELS.
 * Empty means the day matches its type. Prompt days need only their short
 * text (title/body), which the generator already requires.
 */
export function missingContentFields(
  type: CalendarType,
  content: Record<string, unknown>,
): string[] {
  const missing: string[] = [];
  const need = (ok: boolean, field: string) => {
    if (!ok) missing.push(field);
  };
  switch (type) {
    case "recipe":
      need(hasList(content["ingredients"]), "ingredients");
      need(hasList(content["steps"]), "steps");
      break;
    case "quiz":
      need(hasText(content["question"]), "question");
      need(hasText(content["answer"]), "answer");
      break;
    case "challenge":
      need(
        hasList(content["steps"]) || hasText(content["completionCue"]),
        "steps|completionCue",
      );
      break;
    case "mini_lesson":
      need(hasText(content["example"]), "example");
      break;
    case "art":
      need(hasText(content["artPrompt"]), "artPrompt");
      break;
    case "build":
      need(hasText(content["referenceDescription"]), "referenceDescription");
      break;
    case "prompt":
      break;
  }
  return missing;
}

export function describeMissingFields(fields: string[]): string {
  return fields.map((field) => FIELD_LABELS[field] ?? field).join(" and ");
}

/**
 * Art and Build are image-first per the product design. Only the Day 1
 * preview gets an image today; other days of these types are a known gap.
 */
export function typeIsImageFirst(type: CalendarType): boolean {
  return type === "art" || type === "build";
}
