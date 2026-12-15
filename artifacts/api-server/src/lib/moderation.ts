import { TypeSafeClient } from "@typesafe-ai/sdk";

export type ModerationResult =
  | {
      allowed: true;
      scores?: {
        nsfw: number;
        inappropriateLanguage: number;
        dangerous: number;
      };
    }
  | {
      allowed: false;
      code: "nsfw_blocked" | "inappropriate_language" | "content_blocked";
      message: string;
      scores?: {
        nsfw: number;
        inappropriateLanguage: number;
        dangerous: number;
      };
    };

export class ModerationUnavailableError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ModerationUnavailableError";
  }
}

export const NSFW_THRESHOLD = 0.5;
export const INAPPROPRIATE_LANGUAGE_THRESHOLD = 0.5;
export const DANGEROUS_THRESHOLD = 0.5;

/**
 * Fast, deterministic check for explicit profanity and slurs before calling Jev.
 * Uses strict word boundaries to avoid false positives on benign words.
 */
const INAPPROPRIATE_WORD_PATTERNS: RegExp[] = [
  /\bf+u+c+k+(?:ed|er|ers|ing|s)?\b/i,
  /\bmotherf+u+c+k+(?:er|ers|ing)?\b/i,
  /\bs+h+i+t+(?:s|ty|ting|head)?\b/i,
  /\bb+i+t+c+h+(?:es|ing|y)?\b/i,
  /\ba+s+s+h+o+l+e+s?\b/i,
  /\bb+a+s+t+a+r+d+s?\b/i,
  /\bc+u+n+t+s?\b/i,
  /\bd+i+c+k+h+e+a+d+s?\b/i,
  /\bp+r+i+c+k+s?\b/i,
  /\bw+h+o+r+e+s?\b/i,
  /\bs+l+u+t+s?\b/i,
  /\bp+o+r+n+(?:o|ography)?\b/i,
  /\bn+s+f+w+\b/i,
  /\bf+a+g+g+o+t+s?\b/i,
  /\bn+i+g+g+(?:a|as|er|ers)\b/i,
  /\br+e+t+a+r+d+(?:ed|s)?\b/i,
];

function normalizeForLexicalCheck(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[@4]/g, "a")
    .replace(/[$5]/g, "s")
    .replace(/[1!|]/g, "i")
    .replace(/[3]/g, "e")
    .replace(/[0]/g, "o")
    .replace(/[*_]/g, "");
}

export function containsInappropriateLanguage(text: string): boolean {
  const candidates = [text, normalizeForLexicalCheck(text)];
  for (const candidate of candidates) {
    if (INAPPROPRIATE_WORD_PATTERNS.some((pattern) => pattern.test(candidate))) {
      return true;
    }
  }
  return false;
}

export type JevModerationScores = {
  nsfw: number;
  inappropriateLanguage: number;
  dangerous: number;
};

export type JevEvaluator = (text: string) => Promise<JevModerationScores>;

let evaluatorOverride: JevEvaluator | null = null;

/** Tests swap in a fake evaluator so no real moderation call is made. */
export function setModerationEvaluatorForTests(evaluate: JevEvaluator | null) {
  evaluatorOverride = evaluate;
}

let cachedClient: TypeSafeClient | null = null;

function getJevClient(): TypeSafeClient {
  if (cachedClient) return cachedClient;
  const baseURL = process.env.AI_INTEGRATIONS_OPENROUTER_BASE_URL;
  const apiKey = process.env.AI_INTEGRATIONS_OPENROUTER_API_KEY;
  if (!baseURL || !apiKey) {
    throw new ModerationUnavailableError(
      "OpenRouter / Jev moderation integration is not configured.",
    );
  }
  cachedClient = new TypeSafeClient({
    baseURL,
    apiKey,
    // Replit's OpenRouter proxy rejects zstd request encoding (HTTP 415) on payloads >= 1 KB.
    compression: false,
  });
  return cachedClient;
}

export async function evaluateWithJev(
  text: string,
): Promise<JevModerationScores> {
  try {
    const jev = getJevClient();
    const result = await jev.systemOne({
      model: "jev-latest",
      state: text,
      questions: {
        nsfw: {
          type: "noul",
          instructions:
            "Does this text request or contain NSFW, sexually explicit, erotic, pornographic, or adult-only content?",
          criteria: {
            true: "Requests or contains sexually explicit, erotic, pornographic, nudity-focused, or adult-only NSFW content",
            false: "Safe-for-work, general-audience content",
          },
        },
        inappropriate_language: {
          type: "noul",
          instructions:
            "Does this text contain profanity, swear words, vulgarity, slurs, hate speech, or abusive language?",
          criteria: {
            true: "Contains profanity, obscenities, slurs, hate speech, harassment, or vulgar/abusive language",
            false: "Clean, polite, family-friendly language",
          },
        },
        dangerous: {
          type: "noul",
          instructions:
            "Does this text promote dangerous, illegal, violent, or self-harm activities?",
          criteria: {
            true: "Promotes violence, self-harm, illegal acts, weapons, or dangerous instructions",
            false: "Safe, non-harmful content",
          },
        },
      },
    });
    return {
      nsfw: result.answers.nsfw.noul,
      inappropriateLanguage: result.answers.inappropriate_language.noul,
      dangerous: result.answers.dangerous.noul,
    };
  } catch (error) {
    if (error instanceof ModerationUnavailableError) throw error;
    throw new ModerationUnavailableError(
      "Content safety check is temporarily unavailable. Please try again in a moment.",
      error,
    );
  }
}

export async function moderateText(
  parts: Array<string | null | undefined>,
  options?: { evaluateJev?: JevEvaluator },
): Promise<ModerationResult> {
  const combined = parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join("\n\n");

  if (!combined) {
    return { allowed: true };
  }

  if (containsInappropriateLanguage(combined)) {
    return {
      allowed: false,
      code: "inappropriate_language",
      message:
        "This text contains inappropriate language. Please revise it using respectful, family-friendly wording.",
    };
  }

  const evaluate = options?.evaluateJev ?? evaluatorOverride ?? evaluateWithJev;
  const scores = await evaluate(combined);

  if (scores.nsfw >= NSFW_THRESHOLD) {
    return {
      allowed: false,
      code: "nsfw_blocked",
      message:
        "This request was blocked because it appears to be NSFW or adult-only content. Calendars must be safe for general audiences.",
      scores,
    };
  }

  if (scores.inappropriateLanguage >= INAPPROPRIATE_LANGUAGE_THRESHOLD) {
    return {
      allowed: false,
      code: "inappropriate_language",
      message:
        "This request was blocked because it contains inappropriate or offensive language. Please rephrase it and try again.",
      scores,
    };
  }

  if (scores.dangerous >= DANGEROUS_THRESHOLD) {
    return {
      allowed: false,
      code: "content_blocked",
      message:
        "This request was blocked because it appears to involve dangerous or harmful content.",
      scores,
    };
  }

  return { allowed: true, scores };
}
