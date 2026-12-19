import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDayImagePrompt,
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
