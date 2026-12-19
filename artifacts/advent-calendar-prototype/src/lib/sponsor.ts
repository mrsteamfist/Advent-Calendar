/**
 * What the shared-calendar sponsor slot shows, from the API's `sponsor`
 * field. Null means render nothing (the default: the slot is off). Text and
 * an optional https link only: no images, scripts or tracking, so the page
 * makes no extra request for it. Pure, so it can be unit-tested.
 */

export type SponsorData = { label: string; text: string; url: string | null; preview: boolean };

export type SponsorDisplay = {
  label: string;
  text: string;
  /** Opened only when clicked; marked rel="sponsored". */
  href: string | null;
  preview: boolean;
};

export function sponsorDisplay(sponsor: SponsorData | null | undefined): SponsorDisplay | null {
  if (!sponsor || !sponsor.text.trim()) return null;
  let href: string | null = null;
  if (sponsor.url) {
    try {
      const url = new URL(sponsor.url);
      if (url.protocol === 'https:') href = url.href;
    } catch {
      href = null;
    }
  }
  return {
    // A label is always shown so the message is never mistaken for content.
    label: sponsor.label.trim() || (sponsor.preview ? 'Sponsor preview' : 'Sponsored'),
    text: sponsor.text.trim(),
    href: sponsor.preview ? null : href,
    preview: sponsor.preview,
  };
}
