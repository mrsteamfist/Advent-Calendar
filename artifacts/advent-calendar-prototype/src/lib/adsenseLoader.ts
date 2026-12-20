/**
 * Loads Google's AdSense script and requests the one manual ad unit, only
 * after real consent. Written against small window/document interfaces so
 * tests can drive it with mocks and no network.
 *
 * Order (fail closed at every step):
 *   1. liveAdConfig passed (checked by the caller, see adsense.ts).
 *   2. A real IAB TCF v2 CMP on the page (window.__tcfapi) reports either
 *      that GDPR doesn't apply, or consent to purpose 1 (storage/access),
 *      after the user acted or the stored choice loaded. No CMP, no answer,
 *      a refusal or a timeout all block. There is no fallback.
 *   3. Add the official async loader once (deduplicated).
 *   4. Push once per <ins class="adsbygoogle"> element (deduplicated).
 *
 * Code from AdSense Help 9183460 (responsive unit) and 9274516 (loader).
 */
import type { LiveAdConfig } from './adsense.ts';

export const ADSENSE_SCRIPT_ID = 'adsbygoogle-loader';

export function adsenseScriptSrc(client: string): string {
  return `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
}

/** The slice of IAB TCF v2's TCData this code reads. */
export type TcData = {
  gdprApplies?: boolean;
  eventStatus?: 'tcloaded' | 'cmpuishown' | 'useractioncomplete' | string;
  listenerId?: number;
  purpose?: { consents?: Record<string, boolean | undefined> };
};

type TcfApi = (
  command: string,
  version: number,
  callback: (data: TcData, success: boolean) => void,
  parameter?: unknown,
) => void;

export type AdsWindow = {
  __tcfapi?: TcfApi;
  adsbygoogle?: unknown[];
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};

type ScriptLike = {
  id: string;
  src: string;
  async: boolean;
  setAttribute(name: string, value: string): void;
};

export type AdsDocument = {
  getElementById(id: string): unknown;
  querySelector(selector: string): unknown;
  createElement(tag: 'script'): ScriptLike;
  head: { appendChild(node: unknown): unknown };
};

/** Anything with a dataset, like an <ins> element. */
export type AdElement = { dataset: Record<string, string | undefined> };

export type ConsentResult = 'granted' | 'denied' | 'unavailable';

/**
 * Ask the page's TCF CMP. Resolves once there is a final answer (stored
 * choice loaded, or the user acted), or 'unavailable' when there is no CMP
 * or it doesn't answer in time. Never assumes consent.
 */
export function waitForTcfConsent(win: AdsWindow, timeoutMs = 10_000): Promise<ConsentResult> {
  const tcfapi = win.__tcfapi;
  if (typeof tcfapi !== 'function') return Promise.resolve('unavailable');
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: ConsentResult, listenerId?: number) => {
      if (done) return;
      done = true;
      win.clearTimeout(timer);
      if (listenerId !== undefined) {
        try {
          tcfapi('removeEventListener', 2, () => undefined, listenerId);
        } catch {
          // Removing the listener is best effort.
        }
      }
      resolve(result);
    };
    const timer = win.setTimeout(() => finish('unavailable'), timeoutMs);
    try {
      tcfapi('addEventListener', 2, (data, success) => {
        if (!success || !data) return finish('unavailable');
        // Wait for a final answer; the CMP's UI may still be showing.
        if (data.eventStatus !== 'tcloaded' && data.eventStatus !== 'useractioncomplete') return;
        if (data.gdprApplies === false) return finish('granted', data.listenerId);
        finish(data.purpose?.consents?.['1'] === true ? 'granted' : 'denied', data.listenerId);
      });
    } catch {
      finish('unavailable');
    }
  });
}

/** Add Google's async loader once; reuse one that is already on the page. */
export function ensureAdsenseScript(doc: AdsDocument, client: string): { added: boolean } {
  const src = adsenseScriptSrc(client);
  if (doc.getElementById(ADSENSE_SCRIPT_ID)) return { added: false };
  if (doc.querySelector('script[src^="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')) {
    return { added: false };
  }
  const script = doc.createElement('script');
  script.id = ADSENSE_SCRIPT_ID;
  script.async = true;
  script.src = src;
  script.setAttribute('crossorigin', 'anonymous');
  doc.head.appendChild(script);
  return { added: true };
}

/** Request an ad for this element once: (adsbygoogle = window.adsbygoogle || []).push({}). */
export function requestAd(win: AdsWindow, element: AdElement): { requested: boolean } {
  if (element.dataset['adRequested'] === 'true') return { requested: false };
  element.dataset['adRequested'] = 'true';
  (win.adsbygoogle = win.adsbygoogle || []).push({});
  return { requested: true };
}

export type LiveAdOutcome =
  | { status: 'requested'; scriptAdded: boolean }
  | { status: 'already_requested' }
  | { status: 'blocked'; reason: 'consent_unavailable' | 'consent_denied' };

/** Consent first; only then the loader and the ad request. */
export async function startLiveAd(options: {
  win: AdsWindow;
  doc: AdsDocument;
  element: AdElement;
  config: LiveAdConfig;
  consentTimeoutMs?: number;
}): Promise<LiveAdOutcome> {
  const { win, doc, element, config } = options;
  const consent = await waitForTcfConsent(win, options.consentTimeoutMs);
  if (consent === 'unavailable') return { status: 'blocked', reason: 'consent_unavailable' };
  if (consent === 'denied') return { status: 'blocked', reason: 'consent_denied' };
  const { added } = ensureAdsenseScript(doc, config.client);
  const { requested } = requestAd(win, element);
  return requested ? { status: 'requested', scriptAdded: added } : { status: 'already_requested' };
}
