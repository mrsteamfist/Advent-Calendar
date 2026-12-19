/**
 * Optional first-party sponsor slot on the public shared-calendar overview.
 *
 * Off by default. It is plain text plus an optional link that we serve
 * ourselves in the share response: no third-party script, image, pixel,
 * cookie or tracking of any kind, and nothing at all when it is off. No ad
 * network is selected; see docs/advent-calendar-product-design.md "Sponsor
 * slot" for where one would plug in and the privacy review it would need.
 *
 * SPONSOR_SLOT = off (default) | preview | on
 *   preview: a clearly labeled sample message (no link), for layout checks.
 *   on:      SPONSOR_TEXT (required, up to 140 characters) and optional
 *            SPONSOR_URL (https only; anything else is ignored).
 */

export type Sponsor = {
  /** Always shown with the message. */
  label: string;
  text: string;
  url: string | null;
  /** True for the sample message, so nobody mistakes it for a real sponsor. */
  preview: boolean;
};

export const SPONSOR_TEXT_MAX = 140;

export const SPONSOR_PREVIEW: Sponsor = {
  label: "Sponsor preview",
  text: "A sponsor’s short message would appear here. This is a sample, not a real sponsor.",
  url: null,
  preview: true,
};

function httpsUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** The sponsor message to show, or null (the default) to show nothing. */
export function sponsorFromEnv(env: NodeJS.ProcessEnv = process.env): Sponsor | null {
  const mode = env["SPONSOR_SLOT"]?.trim().toLowerCase();
  if (mode === "preview") return SPONSOR_PREVIEW;
  if (mode !== "on") return null;
  const text = env["SPONSOR_TEXT"]?.trim();
  if (!text) return null;
  return {
    label: "Sponsored",
    text: text.slice(0, SPONSOR_TEXT_MAX),
    url: httpsUrl(env["SPONSOR_URL"]),
    preview: false,
  };
}
