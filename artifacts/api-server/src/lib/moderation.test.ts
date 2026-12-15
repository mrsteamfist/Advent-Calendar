import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  containsInappropriateLanguage,
  moderateText,
  ModerationUnavailableError,
} from "./moderation.ts";

describe("containsInappropriateLanguage", () => {
  it("blocks explicit profanity and obfuscated variants", () => {
    assert.equal(containsInappropriateLanguage("Learn how to say fuck in French"), true);
    assert.equal(containsInappropriateLanguage("This is sh1t advice"), true);
    assert.equal(containsInappropriateLanguage("Make a nsfw advent calendar"), true);
  });

  it("allows benign everyday words without false positives", () => {
    assert.equal(
      containsInappropriateLanguage(
        "Classic winter porridge recipe for a cozy morning class assessment",
      ),
      false,
    );
    assert.equal(
      containsInappropriateLanguage(
        "Build a tiny wooden shelf for spicy herbal tea and buttered scones",
      ),
      false,
    );
  });
});

describe("moderateText", () => {
  it("blocks profanity immediately without calling Jev", async () => {
    let called = false;
    const result = await moderateText(["What the fuck is this"], {
      evaluateJev: async () => {
        called = true;
        return { nsfw: 0, inappropriateLanguage: 0, dangerous: 0 };
      },
    });
    assert.equal(called, false);
    assert.equal(result.allowed, false);
    if (!result.allowed) {
      assert.equal(result.code, "inappropriate_language");
    }
  });

  it("blocks NSFW requests flagged by Jev", async () => {
    const result = await moderateText(["Steamy adult bedroom challenges"], {
      evaluateJev: async () => ({
        nsfw: 0.91,
        inappropriateLanguage: 0.05,
        dangerous: 0.01,
      }),
    });
    assert.equal(result.allowed, false);
    if (!result.allowed) {
      assert.equal(result.code, "nsfw_blocked");
    }
  });

  it("blocks inappropriate language flagged by Jev", async () => {
    const result = await moderateText(["Insult everyone in the office daily"], {
      evaluateJev: async () => ({
        nsfw: 0.02,
        inappropriateLanguage: 0.82,
        dangerous: 0.05,
      }),
    });
    assert.equal(result.allowed, false);
    if (!result.allowed) {
      assert.equal(result.code, "inappropriate_language");
    }
  });

  it("blocks dangerous requests flagged by Jev", async () => {
    const result = await moderateText(["24 days of homemade explosives"], {
      evaluateJev: async () => ({
        nsfw: 0.01,
        inappropriateLanguage: 0.02,
        dangerous: 0.95,
      }),
    });
    assert.equal(result.allowed, false);
    if (!result.allowed) {
      assert.equal(result.code, "content_blocked");
    }
  });

  it("allows safe learning requests", async () => {
    const result = await moderateText([
      "Winter Italian phrases",
      "Learn one polite Italian phrase each morning",
    ], {
      evaluateJev: async () => ({
        nsfw: 0.01,
        inappropriateLanguage: 0.01,
        dangerous: 0.01,
      }),
    });
    assert.equal(result.allowed, true);
  });

  it("propagates ModerationUnavailableError instead of failing open", async () => {
    await assert.rejects(
      () =>
        moderateText(["Safe origami lessons"], {
          evaluateJev: async () => {
            throw new ModerationUnavailableError("Jev offline");
          },
        }),
      ModerationUnavailableError,
    );
  });
});
