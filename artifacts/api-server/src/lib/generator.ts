import type { Calendar, CalendarDay } from "@workspace/db";
import { describeMissingFields, missingContentFields } from "./dayContent.ts";

/** Model served by Replit's OpenAI AI Integration; override with AI_GENERATION_MODEL. */
export const GENERATION_MODEL =
  process.env["AI_GENERATION_MODEL"] || "gpt-6.1-sol";

/** Image model; override with AI_IMAGE_MODEL. */
export const IMAGE_MODEL = process.env["AI_IMAGE_MODEL"] || "gpt-image-2";

/** The slice of the OpenAI SDK client the generator uses. */
export type ChatCompletionClient = {
  images?: {
    generate(params: {
      model: string;
      prompt: string;
      size: "1024x1024";
    }): Promise<{ data?: { b64_json?: string | null }[] | null }>;
  };
  chat: {
    completions: {
      create(params: {
        model: string;
        max_completion_tokens: number;
        response_format: { type: "json_object" };
        messages: { role: "system" | "user"; content: string }[];
      }): Promise<{
        choices: { message?: { content?: string | null } | null }[];
      }>;
    };
  };
};

let clientOverride: ChatCompletionClient | null = null;

/** Tests swap in a fake client so no real AI call is made. */
export function setGenerationClientForTests(
  client: ChatCompletionClient | null,
) {
  clientOverride = client;
}

export function isAiIntegrationConfigured(): boolean {
  return Boolean(
    process.env["AI_INTEGRATIONS_OPENAI_BASE_URL"] &&
    process.env["AI_INTEGRATIONS_OPENAI_API_KEY"],
  );
}

/**
 * Replit's OpenAI AI Integration client. Loaded lazily: the integration
 * package throws on import when its env vars are missing, and that must not
 * stop the rest of the API from starting.
 */
async function getClient(): Promise<ChatCompletionClient> {
  if (clientOverride) return clientOverride;
  if (!isAiIntegrationConfigured()) {
    throw new GenerationError(
      "AI generation isn't set up. Add Replit's OpenAI AI Integration to this Repl, then restart the API server.",
    );
  }
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  return openai as unknown as ChatCompletionClient;
}

export type GeneratedDayPayload = {
  title: string;
  body: string;
  content: Record<string, unknown>;
};

export class GenerationError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "GenerationError";
  }
}

function typeInstructions(calendar: Calendar): string {
  switch (calendar.type) {
    case "recipe":
      return [
        "Format: Recipe entry.",
        'Include `content` with: `{ "prepTime": "e.g. 15 min", "ingredients": ["..."], "steps": ["..."] }`.',
      ].join(" ");
    case "quiz":
      return [
        "Format: Quiz entry with one clear question and an answer reveal.",
        'Include `content` with: `{ "question": "...", "options": ["A", "B", "C"], "answer": "...", "explanation": "..." }`.',
      ].join(" ");
    case "challenge":
      return [
        "Format: Concrete daily challenge that fits in a short sitting.",
        'Include `content` with: `{ "steps": ["..."], "completionCue": "..." }`.',
      ].join(" ");
    case "mini_lesson":
      return [
        "Format: Short mini-lesson teaching one clear concept.",
        'Include `content` with: `{ "example": "...", "takeaway": "..." }`.',
      ].join(" ");
    case "prompt":
      return [
        "Format: A thoughtful reflection prompt of a few words, shown over a subtle background. Keep `body` to one short sentence.",
        'Include `content` with: `{ "reflectionCue": "..." }`.',
      ].join(" ");
    case "art":
      return [
        `Format: Art entry (${calendar.artMode === "coloring" ? "printable coloring page idea" : "standalone illustration idea"}).`,
        'Include `content` with: `{ "artPrompt": "...", "styleNote": "..." }`.',
      ].join(" ");
    case "build":
      return [
        "Format: Build reference idea for a small object someone can model or craft (no 3D model or STL file is generated).",
        'Include `content` with: `{ "referenceDescription": "...", "dimensionsHint": "..." }`.',
      ].join(" ");
    default:
      return "Include a helpful `content` object with extra details for the day.";
  }
}

/**
 * Difficulty band for a day. Bands scale with the calendar's length: the
 * first quarter is beginner, up to two thirds intermediate, the rest advanced
 * (for 24 days: 1-6, 7-16, 17-24; for 12 days: 1-3, 4-8, 9-12).
 */
export function difficultyGuidance(
  dayNumber: number,
  dayCount: number,
  progressive: boolean,
): string {
  if (!progressive) {
    return "Keep the difficulty approachable and steady.";
  }
  const where = `Day ${dayNumber} of ${dayCount}`;
  if (dayNumber * 4 <= dayCount) {
    return `Progressive difficulty is enabled: ${where} should be an easy, welcoming beginner step.`;
  }
  if (dayNumber * 3 <= dayCount * 2) {
    return `Progressive difficulty is enabled: ${where} should be an intermediate step that builds on earlier familiarity.`;
  }
  return `Progressive difficulty is enabled: ${where} should be a more involved, rewarding advanced step.`;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sanitizeContent(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val === "string" && val.trim()) {
      clean[key] = val.trim().slice(0, 1000);
    } else if (Array.isArray(val)) {
      const items = val
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => item.trim().slice(0, 400))
        .slice(0, 20);
      if (items.length > 0) clean[key] = items;
    }
  }
  return clean;
}

export function flattenGeneratedDayForModeration(
  day: GeneratedDayPayload,
): string[] {
  const parts: string[] = [day.title, day.body];
  for (const val of Object.values(day.content)) {
    if (typeof val === "string") {
      parts.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string") parts.push(item);
      }
    }
  }
  return parts;
}

export async function generateCalendarDayContent(params: {
  calendar: Calendar;
  dayNumber: number;
  existingDays: CalendarDay[];
  instructions?: string;
}): Promise<GeneratedDayPayload> {
  const { calendar, dayNumber, existingDays, instructions } = params;
  const otherTitles = existingDays
    .filter((d) => d.dayNumber !== dayNumber && d.title?.trim())
    .map((d) => `Day ${d.dayNumber}: ${d.title!.trim()}`);

  const systemPrompt = [
    `You create warm, practical, strictly family-friendly (SFW) daily entries for a ${calendar.dayCount}-day learning advent calendar called Day by Day.`,
    "Never include NSFW, sexually explicit, hateful, abusive, profane, or dangerous content.",
    "Respond ONLY with a valid JSON object matching this shape:",
    '{ "title": string (max 120 chars), "body": string (2-4 concise, engaging sentences), "content": object }.',
  ].join(" ");

  const userPrompt = [
    `Calendar title: ${calendar.title}`,
    `Goal: ${calendar.goal}`,
    `Calendar type: ${calendar.type}`,
    calendar.typeDetail ? `Type detail: ${calendar.typeDetail}` : null,
    calendar.dailyMinutes ? `Target time: ${calendar.dailyMinutes} minutes` : null,
    `Theme vibe: ${calendar.theme.name}`,
    `Day to generate: Day ${dayNumber} of ${calendar.dayCount}`,
    typeInstructions(calendar),
    difficultyGuidance(dayNumber, calendar.dayCount, calendar.progressiveDifficulty),
    otherTitles.length > 0
      ? `Already written days (make Day ${dayNumber} distinct): ${otherTitles.join("; ")}`
      : null,
    instructions?.trim() ? `Extra guidance for this day: ${instructions.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const client = await getClient();
    const response = await client.chat.completions.create({
      model: GENERATION_MODEL,
      max_completion_tokens: 8192,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    });

    const raw = response.choices[0]?.message?.content;
    if (!raw) {
      throw new GenerationError("The AI model returned an empty response.");
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const title = asString(parsed.title).slice(0, 200);
    const body = asString(parsed.body).slice(0, 10000);
    const content = sanitizeContent(parsed.content);

    if (!title || !body) {
      throw new GenerationError(
        "The AI model returned an incomplete day entry. Please try again.",
      );
    }
    const missing = missingContentFields(calendar.type, content);
    if (missing.length) {
      throw new GenerationError(
        `The AI model left out ${describeMissingFields(missing)} for Day ${dayNumber}. Please try again.`,
      );
    }

    return { title, body, content };
  } catch (error) {
    if (error instanceof GenerationError) throw error;
    throw new GenerationError(
      "Day generation failed. Please try again in a moment.",
      error,
    );
  }
}

export type GeneratedImage = { mimeType: string; dataBase64: string };

/** Text prompt for a day's illustration. Pure, so it can be unit-tested. */
export function buildDayImagePrompt(
  calendar: Pick<
    Calendar,
    "title" | "goal" | "type" | "artMode" | "theme" | "dayCount"
  >,
  day: GeneratedDayPayload,
  dayNumber = 1,
): string {
  const text = (key: string) =>
    typeof day.content[key] === "string" ? (day.content[key] as string) : null;
  // Art draws its art description; Build shows the object to make.
  const subject =
    (calendar.type === "art" && text("artPrompt")) ||
    (calendar.type === "build" && text("referenceDescription")) ||
    text("artPrompt") ||
    `${day.title}. ${day.body}`;
  const style =
    calendar.type === "art" && calendar.artMode === "coloring"
      ? "Black-and-white line art coloring page with clean, open outlines and no shading."
      : calendar.type === "build"
        ? "Clear reference picture of the finished object on a plain background, showing its shape and parts."
        : "Warm, cozy, hand-drawn storybook illustration with soft paper texture.";
  return [
    `An illustration for Day ${dayNumber} of a ${calendar.dayCount}-day advent calendar called "${calendar.title}" (goal: ${calendar.goal}).`,
    `Subject: ${subject}`,
    `Style: ${style} Mood inspired by the "${calendar.theme.name}" theme.`,
    "Strictly family-friendly. No text, letters, numbers, logos or watermarks.",
  ].join("\n");
}

/** Generate a day's illustration. Throws GenerationError on failure. */
export async function generateDayImage(prompt: string): Promise<GeneratedImage> {
  try {
    const client = await getClient();
    if (!client.images) {
      throw new GenerationError("Image generation isn't available.");
    }
    const response = await client.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: "1024x1024",
    });
    const dataBase64 = response.data?.[0]?.b64_json ?? "";
    if (!dataBase64) {
      throw new GenerationError("The AI model returned no image.");
    }
    return { mimeType: "image/png", dataBase64 };
  } catch (error) {
    if (error instanceof GenerationError) throw error;
    throw new GenerationError(
      "Image generation failed. Please try again in a moment.",
      error,
    );
  }
}
