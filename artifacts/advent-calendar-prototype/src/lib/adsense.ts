/**
 * Google AdSense for My Advent Calendar: site verification, an inert preview,
 * and one gated, manually placed responsive ad unit on the shared calendar
 * overview. Live serving fails closed: Google's script loads only when every
 * gate in `liveAdConfig` passes AND real consent is reported at runtime
 * (adsenseLoader.ts). Auto ads are never requested by this code.
 *
 * Formats follow Google's AdSense Help (checked 2026-12-20):
 * - Verification meta tag, a standalone method, placed in <head>
 *   (support.google.com/adsense/answer/12169212):
 *     <meta name="google-adsense-account" content="ca-pub-0000000000000000">
 * - ads.txt line, served from the site root with HTTP 200
 *   (support.google.com/adsense/answer/12171612, /7679060):
 *     google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0
 *
 * - Responsive ad unit and loader (support.google.com/adsense/answer/9183460)
 *   and age treatment, data-tag-for-age-treatment 1/2/0 (/3248194).
 * Live serving needs Google's approval plus owner decisions on consent (a
 * certified TCF CMP) and age treatment; see
 * docs/advent-calendar-product-design.md "Google AdSense".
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
 * The shared-calendar ad slot: "off" (default, renders nothing), "preview"
 * (an inert, labeled placeholder; no Google code) or "live" (the real ad
 * unit, still blocked unless every gate in liveAdConfig passes). Anything
 * else is off.
 */
export type AdSlotMode = 'off' | 'preview' | 'live';

export function adSlotMode(raw: string | undefined | null): AdSlotMode {
  const value = (raw ?? '').trim().toLowerCase();
  return value === 'preview' || value === 'live' ? value : 'off';
}

/** Google's documented age-treatment tag values (AdSense Help 3248194). */
export const AGE_TREATMENT_TAG = { child: '1', teen: '2', none: '0' } as const;
export type AgeTreatment = keyof typeof AGE_TREATMENT_TAG;

/** Why live ads are blocked. Each must be fixed by explicit owner config. */
export type LiveAdBlock =
  | 'not_live_mode'
  | 'publisher_id_missing'
  | 'publisher_id_invalid'
  | 'ad_slot_id_missing'
  | 'ad_slot_id_invalid'
  | 'site_not_approved'
  | 'age_treatment_missing'
  | 'age_treatment_invalid'
  | 'consent_mode_missing'
  | 'consent_mode_unsupported';

export type LiveAdConfig = {
  client: string;
  adSlot: string;
  ageTag: (typeof AGE_TREATMENT_TAG)[AgeTreatment];
  /** Only TCF: a real certified CMP must report consent on the page. */
  consent: 'tcf';
};

export type LiveAdDecision =
  | { ok: true; config: LiveAdConfig }
  | { ok: false; blocks: LiveAdBlock[] };

/** AdSense ad unit IDs (data-ad-slot) are 10 digits. */
const AD_SLOT_ID = /^\d{10}$/;

/**
 * All gates for live ads, from build-time settings. Fails closed: any
 * missing or invalid value blocks, and every reason is reported.
 *
 *   VITE_ADSENSE_SLOT=live              owner opt-in
 *   VITE_ADSENSE_CLIENT                 ca-pub-… (filled from ADSENSE_PUBLISHER_ID)
 *   VITE_ADSENSE_AD_SLOT_ID             real ad unit ID from AdSense (10 digits)
 *   VITE_ADSENSE_SITE_APPROVED=yes      owner confirms Google approved the site
 *   VITE_ADSENSE_AGE_TREATMENT          child | teen | none (owner decision)
 *   VITE_ADSENSE_CONSENT=tcf            consent via a certified TCF CMP
 */
export function liveAdConfig(env: Record<string, string | undefined>): LiveAdDecision {
  const blocks: LiveAdBlock[] = [];
  if (adSlotMode(env['VITE_ADSENSE_SLOT']) !== 'live') blocks.push('not_live_mode');

  let client = '';
  try {
    const publisher = parsePublisherId(env['VITE_ADSENSE_CLIENT']);
    if (publisher) client = publisher.client;
    else blocks.push('publisher_id_missing');
  } catch {
    blocks.push('publisher_id_invalid');
  }

  const adSlot = (env['VITE_ADSENSE_AD_SLOT_ID'] ?? '').trim();
  if (!adSlot) blocks.push('ad_slot_id_missing');
  else if (!AD_SLOT_ID.test(adSlot)) blocks.push('ad_slot_id_invalid');

  if ((env['VITE_ADSENSE_SITE_APPROVED'] ?? '').trim().toLowerCase() !== 'yes') {
    blocks.push('site_not_approved');
  }

  const age = (env['VITE_ADSENSE_AGE_TREATMENT'] ?? '').trim().toLowerCase();
  if (!age) blocks.push('age_treatment_missing');
  else if (!(age in AGE_TREATMENT_TAG)) blocks.push('age_treatment_invalid');

  const consent = (env['VITE_ADSENSE_CONSENT'] ?? '').trim().toLowerCase();
  if (!consent) blocks.push('consent_mode_missing');
  else if (consent !== 'tcf') blocks.push('consent_mode_unsupported');

  if (blocks.length) return { ok: false, blocks };
  return {
    ok: true,
    config: { client, adSlot, ageTag: AGE_TREATMENT_TAG[age as AgeTreatment], consent: 'tcf' },
  };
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
    /** The app reads the same validated ID for the ad unit (never hardcoded). */
    config() {
      return {
        define: {
          'import.meta.env.VITE_ADSENSE_CLIENT': JSON.stringify(config.publisher?.client ?? ''),
        },
      };
    },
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
