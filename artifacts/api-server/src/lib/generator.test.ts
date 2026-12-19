import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Calendar } from "@workspace/db";
import {
  buildDayImagePrompt,
  difficultyGuidance,
  generateCalendarDayContent,
  generateDayImage,
  GenerationError,
  setGenerationClientForTests,
} from "./generator.ts";

const calendar = {
  title: "Winter sketches",
  goal: "Draw a little every day",
  type: "challenge" as const,
  artMode: null,
  theme: { name: "Pine & paper" },
  dayCount: 24,
};
const day = {
  title: "Draw a pinecone",
  body: "Look closely at one pinecone and sketch its scales.",
  content: {},
};

function clientWith(images?: unknown) {
  return {
    ...(images ? { images } : {}),
    chat: { completions: { create: async () => ({ choices: [] }) } },
  } as never;
}

afterEach(() => setGenerationClientForTests(null));

describe("buildDayImagePrompt", () => {
  it("describes the day, the calendar and the theme, with no text in the image", () => {
    const prompt = buildDayImagePrompt(calendar, day);
    assert.match(prompt, /Winter sketches/);
    assert.match(prompt, /Draw a little every day/);
    assert.match(prompt, /Draw a pinecone\. Look closely/);
    assert.match(prompt, /Pine & paper/);
    assert.match(prompt, /storybook illustration/);
    assert.match(prompt, /No text, letters, numbers/);
    assert.match(prompt, /family-friendly/);
  });

  it("uses the art prompt and line-art style for coloring calendars", () => {
    const prompt = buildDayImagePrompt(
      { ...calendar, type: "art", artMode: "coloring" },
      { ...day, content: { artPrompt: "A fox curled up in snow" } },
    );
    assert.match(prompt, /Subject: A fox curled up in snow/);
    assert.doesNotMatch(prompt, /Draw a pinecone/);
    assert.match(prompt, /coloring page/);
  });

  it("shows the object to make for Build calendars", () => {
    const prompt = buildDayImagePrompt(
      { ...calendar, type: "build" },
      { ...day, content: { referenceDescription: "A small wooden star ornament" } },
    );
    assert.match(prompt, /Subject: A small wooden star ornament/);
    assert.match(prompt, /reference picture of the finished object/);
  });

  it("names the day it is for", () => {
    assert.match(buildDayImagePrompt(calendar, day), /Day 1 of a 24-day/);
    assert.match(buildDayImagePrompt({ ...calendar, dayCount: 12 }, day, 12), /Day 12 of a 12-day/);
  });

  it("names the calendar's length", () => {
    assert.match(buildDayImagePrompt({ ...calendar, dayCount: 12 }, day), /12-day/);
    assert.match(buildDayImagePrompt(calendar, day), /24-day/);
  });
});

describe("difficultyGuidance", () => {
  const band = (day: number, count: number) => {
    const text = difficultyGuidance(day, count, true);
    return /beginner/.test(text) ? "easy" : /intermediate/.test(text) ? "mid" : "hard";
  };

  it("keeps the original 24-day bands", () => {
    assert.deepEqual(
      [1, 6, 7, 16, 17, 24].map((d) => band(d, 24)),
      ["easy", "easy", "mid", "mid", "hard", "hard"],
    );
  });

  it("scales the bands to 12 days", () => {
    assert.deepEqual(
      [1, 3, 4, 8, 9, 12].map((d) => band(d, 12)),
      ["easy", "easy", "mid", "mid", "hard", "hard"],
    );
    assert.match(difficultyGuidance(9, 12, true), /Day 9 of 12/);
  });

  it("stays steady when progression is off", () => {
    assert.match(difficultyGuidance(24, 24, false), /approachable and steady/);
  });
});

describe("generateCalendarDayContent", () => {
  const recipeCalendar = {
    title: "Cozy breakfasts",
    goal: "Cook a warm breakfast",
    type: "recipe",
    typeDetail: null,
    artMode: null,
    dailyMinutes: null,
    progressiveDifficulty: false,
    theme: { name: "Pine & paper" },
    dayCount: 12,
  } as unknown as Calendar;

  function chatReturning(payload: unknown, prompts: string[] = []) {
    return {
      chat: {
        completions: {
          create: async (params: { messages: { content: string }[] }) => {
            prompts.push(params.messages.map((m) => m.content).join("\n"));
            return { choices: [{ message: { content: JSON.stringify(payload) } }] };
          },
        },
      },
    } as never;
  }

  it("asks for the day out of the calendar's length", async () => {
    const prompts: string[] = [];
    setGenerationClientForTests(
      chatReturning(
        { title: "Oat bowl", body: "Warm oats.", content: { ingredients: ["oats"], steps: ["cook"] } },
        prompts,
      ),
    );
    const day = await generateCalendarDayContent({
      calendar: recipeCalendar,
      dayNumber: 3,
      existingDays: [],
    });
    assert.deepEqual(day.content, { ingredients: ["oats"], steps: ["cook"] });
    assert.match(prompts[0], /Day to generate: Day 3 of 12/);
    assert.match(prompts[0], /12-day learning advent calendar/);
  });

  it("rejects a day that leaves out what its type needs", async () => {
    setGenerationClientForTests(
      chatReturning({ title: "Oat bowl", body: "Warm oats.", content: { steps: ["cook"] } }),
    );
    await assert.rejects(
      generateCalendarDayContent({ calendar: recipeCalendar, dayNumber: 3, existingDays: [] }),
      (error: unknown) => {
        assert.ok(error instanceof GenerationError);
        assert.match(error.message, /left out ingredients for Day 3/);
        return true;
      },
    );
  });
});

describe("generateDayImage", () => {
  it("returns the image the model made", async () => {
    let request: { model: string; size: string } | undefined;
    setGenerationClientForTests(
      clientWith({
        generate: async (params: { model: string; size: string }) => {
          request = params;
          return { data: [{ b64_json: "aW1hZ2U=" }] };
        },
      }),
    );
    const image = await generateDayImage("a prompt");
    assert.deepEqual(image, { mimeType: "image/png", dataBase64: "aW1hZ2U=" });
    assert.equal(request?.size, "1024x1024");
  });

  it("fails clearly when the model returns no image", async () => {
    setGenerationClientForTests(
      clientWith({ generate: async () => ({ data: [] }) }),
    );
    await assert.rejects(generateDayImage("a prompt"), (error: unknown) => {
      assert.ok(error instanceof GenerationError);
      assert.match(error.message, /no image/);
      return true;
    });
  });

  it("wraps provider errors in a GenerationError", async () => {
    setGenerationClientForTests(
      clientWith({
        generate: async () => {
          throw new Error("provider down");
        },
      }),
    );
    await assert.rejects(generateDayImage("a prompt"), GenerationError);
  });

  it("fails clearly when the client cannot make images", async () => {
    setGenerationClientForTests(clientWith());
    await assert.rejects(generateDayImage("a prompt"), /isn't available/);
  });
});
