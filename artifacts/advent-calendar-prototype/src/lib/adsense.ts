/**
 * Google AdSense preparation for My Advent Calendar: site verification and
 * an inert preview of the one planned ad slot. It never loads Google's
 * script or makes a network request.
 *
 * Formats follow Google's AdSense Help (checked 2026-12-20):
 * - Verification meta tag, a standalone method, placed in <head>
 *   (support.google.com/adsense/answer/12169212):
 *     <meta name="google-adsense-account" content="ca-pub-0000000000000000">
 * - ads.txt line, served from the site root with HTTP 200
 *   (support.google.com/adsense/answer/12171612, /7679060):
 *     google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0
 *
 * Live ad serving is deliberately not implemented. It needs Google's
 * approval of the site plus owner decisions on consent (certified CMP) and
 * age treatment; see docs/advent-calendar-product-design.md "Google AdSense".
 *
 * Pure and erasable TypeScript, so vite.config.ts, the app and Node's
 * built-in test runner can all import it.
 */

/** Google's certification authority ID for AdSense ads.txt lines. */
export const ADSENSE_ADS_TXT_CERT_ID = 'f08c47fec0942fa0';

export type AdsensePublisher = {
  /** Form used by the meta tag and ad code: ca-pub-XXXXXXXXXXXXXXXX. */
  client: string;
  /** Form used by ads.txt: pub-XXXXXXXXXXXXXXXX. */
  pub: string;
};

const PUBLISHER_ID = /^(?:ca-)?pub-(\d{16})$/;

/**
 * Validate a publisher ID ("ca-pub-" or "pub-" plus 16 digits). Empty means
 * not configured (null). Anything else is a configuration error and throws,
 * so a typo can't ship as a broken verification tag.
 */
export function parsePublisherId(raw: string | undefined | null): AdsensePublisher | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const match = PUBLISHER_ID.exec(value);
  if (!match) {
    throw new Error(
      `ADSENSE_PUBLISHER_ID must look like ca-pub- followed by 16 digits (got "${value}").`,
    );
  }
  return { client: `ca-pub-${match[1]}`, pub: `pub-${match[1]}` };
}

export type AdsenseBuildConfig = {
  publisher: AdsensePublisher | null;
  /** Emit /ads.txt (only with a publisher ID and ADSENSE_ADS_TXT=on). */
  adsTxt: boolean;
};

/** Build-time settings from the environment. Everything is off by default. */
export function adsenseBuildConfig(env: Record<string, string | undefined>): AdsenseBuildConfig {
  const publisher = parsePublisherId(env['ADSENSE_PUBLISHER_ID']);
  const adsTxtFlag = (env['ADSENSE_ADS_TXT'] ?? '').trim().toLowerCase();
  if (adsTxtFlag && adsTxtFlag !== 'on' && adsTxtFlag !== 'off') {
    throw new Error(`ADSENSE_ADS_TXT must be "on" or "off" (got "${adsTxtFlag}").`);
  }
  if (adsTxtFlag === 'on' && !publisher) {
    throw new Error('ADSENSE_ADS_TXT=on needs ADSENSE_PUBLISHER_ID.');
  }
  return { publisher, adsTxt: adsTxtFlag === 'on' };
}

/** The verification meta tag, exactly as AdSense documents it. */
export function verificationMetaTag(publisher: AdsensePublisher): string {
  return `<meta name="google-adsense-account" content="${publisher.client}">`;
}

/** ads.txt contents: one AdSense line, plain text with a trailing newline. */
export function adsTxtContent(publisher: AdsensePublisher): string {
  return `google.com, ${publisher.pub}, DIRECT, ${ADSENSE_ADS_TXT_CERT_ID}\n`;
}

/**
 * Insert the meta tag just before </head>. Returns the HTML unchanged when
 * there is no publisher ID.
 */
export function withVerificationTag(html: string, publisher: AdsensePublisher | null): string {
  if (!publisher) return html;
  if (!html.includes('</head>')) throw new Error('index.html has no </head>.');
  return html.replace('</head>', `    ${verificationMetaTag(publisher)}\n  </head>`);
}

/**
 * The shared-calendar ad slot: "off" (default, renders nothing) or "preview"
 * (an inert, labeled placeholder; no Google code). Any other value, including
 * a hoped-for "live", is treated as off: live serving isn't built yet.
 */
export type AdSlotMode = 'off' | 'preview';

export function adSlotMode(raw: string | undefined | null): AdSlotMode {
  return (raw ?? '').trim().toLowerCase() === 'preview' ? 'preview' : 'off';
}

/** Minimal shape of the Vite plugin hooks used here (avoids a vite import). */
type EmitFile = (file: { type: 'asset'; fileName: string; source: string }) => void;

/**
 * Vite plugin: adds the verification meta tag to index.html and emits
 * /ads.txt at build time, only when configured. Adds nothing by default.
 */
export function adsenseVerificationPlugin(env: Record<string, string | undefined>) {
  const config = adsenseBuildConfig(env);
  return {
    name: 'adsense-verification',
    transformIndexHtml(html: string): string {
      return withVerificationTag(html, config.publisher);
    },
    generateBundle(this: { emitFile: EmitFile }): void {
      if (config.adsTxt && config.publisher) {
        this.emitFile({ type: 'asset', fileName: 'ads.txt', source: adsTxtContent(config.publisher) });
      }
    },
  };
}
