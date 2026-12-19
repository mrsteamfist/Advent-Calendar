import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  describeMissingFields,
  missingContentFields,
  typeIsImageFirst,
} from "./dayContent.ts";

/** A complete day for each of the seven calendar types. */
const complete = {
  art: { artPrompt: "A fox in snow", styleNote: "Soft pencil" },
  build: { referenceDescription: "A wooden star ornament", dimensionsHint: "8 cm" },
  prompt: { reflectionCue: "Notice one small kindness" },
  recipe: { prepTime: "15 min", ingredients: ["oats", "milk"], steps: ["Heat", "Stir"] },
  quiz: { question: "Which bird stays in winter?", options: ["Robin", "Swallow"], answer: "Robin", explanation: "Robins stay." },
  challenge: { steps: ["Draw three lines"], completionCue: "You made a shape" },
  mini_lesson: { example: "Turn a plant toward light", takeaway: "Plants lean to light" },
} as const;

describe("missingContentFields", () => {
  for (const [type, content] of Object.entries(complete)) {
    it(`accepts a complete ${type} day`, () => {
      assert.deepEqual(missingContentFields(type as never, { ...content }), []);
    });
  }

  it("names what each type is missing", () => {
    assert.deepEqual(missingContentFields("recipe", {}), ["ingredients", "steps"]);
    assert.deepEqual(missingContentFields("quiz", { question: "Q?" }), ["answer"]);
    assert.deepEqual(missingContentFields("challenge", {}), ["steps|completionCue"]);
    assert.deepEqual(missingContentFields("mini_lesson", { takeaway: "t" }), ["example"]);
    assert.deepEqual(missingContentFields("art", { styleNote: "s" }), ["artPrompt"]);
    assert.deepEqual(missingContentFields("build", {}), ["referenceDescription"]);
  });

  it("lets a challenge use steps or a completion cue", () => {
    assert.deepEqual(missingContentFields("challenge", { steps: ["Try it"] }), []);
    assert.deepEqual(missingContentFields("challenge", { completionCue: "Done" }), []);
  });

  it("treats blank text and empty lists as missing", () => {
    assert.deepEqual(
      missingContentFields("recipe", { ingredients: ["  "], steps: [] }),
      ["ingredients", "steps"],
    );
    assert.deepEqual(missingContentFields("art", { artPrompt: "   " }), ["artPrompt"]);
  });

  it("needs nothing extra for a prompt beyond its short text", () => {
    assert.deepEqual(missingContentFields("prompt", {}), []);
  });

  it("describes missing fields in plain words", () => {
    assert.equal(describeMissingFields(["ingredients", "steps"]), "ingredients and steps");
    assert.equal(describeMissingFields(["referenceDescription"]), "a build reference description");
  });
});

describe("typeIsImageFirst", () => {
  it("is true only for Art and Build", () => {
    for (const type of Object.keys(complete)) {
      assert.equal(typeIsImageFirst(type as never), type === "art" || type === "build", type);
    }
  });
});
