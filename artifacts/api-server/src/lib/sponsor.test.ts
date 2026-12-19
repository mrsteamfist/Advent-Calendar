import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SPONSOR_PREVIEW, SPONSOR_TEXT_MAX, sponsorFromEnv } from "./sponsor.ts";

describe("sponsorFromEnv", () => {
  it("is off by default and for unknown modes", () => {
    assert.equal(sponsorFromEnv({}), null);
    assert.equal(sponsorFromEnv({ SPONSOR_SLOT: "off", SPONSOR_TEXT: "Hi" }), null);
    assert.equal(sponsorFromEnv({ SPONSOR_SLOT: "yes", SPONSOR_TEXT: "Hi" }), null);
    assert.equal(sponsorFromEnv({ SPONSOR_TEXT: "Hi", SPONSOR_URL: "https://x.example" }), null);
  });

  it("shows a labeled sample in preview mode, with no link", () => {
    const sponsor = sponsorFromEnv({ SPONSOR_SLOT: "preview" });
    assert.deepEqual(sponsor, SPONSOR_PREVIEW);
    assert.equal(sponsor?.preview, true);
    assert.equal(sponsor?.url, null);
    assert.match(sponsor!.label, /preview/i);
    assert.match(sponsor!.text, /not a real sponsor/);
  });

  it("shows the configured text and https link when on", () => {
    assert.deepEqual(
      sponsorFromEnv({ SPONSOR_SLOT: "on", SPONSOR_TEXT: "  Winter books at the corner shop ", SPONSOR_URL: "https://shop.example/winter" }),
      { label: "Sponsored", text: "Winter books at the corner shop", url: "https://shop.example/winter", preview: false },
    );
  });

  it("needs text when on", () => {
    assert.equal(sponsorFromEnv({ SPONSOR_SLOT: "on" }), null);
    assert.equal(sponsorFromEnv({ SPONSOR_SLOT: "on", SPONSOR_TEXT: "   " }), null);
  });

  it("drops links that aren't plain https", () => {
    for (const url of ["http://shop.example", "javascript:alert(1)", "data:text/html,hi", "https://user:pw@shop.example", "not a url"]) {
      assert.equal(sponsorFromEnv({ SPONSOR_SLOT: "on", SPONSOR_TEXT: "Hi", SPONSOR_URL: url })?.url, null, url);
    }
  });

  it("keeps the message short", () => {
    const sponsor = sponsorFromEnv({ SPONSOR_SLOT: "on", SPONSOR_TEXT: "x".repeat(500) });
    assert.equal(sponsor?.text.length, SPONSOR_TEXT_MAX);
  });
});
