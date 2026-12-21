/**
 * The one AdSense slot, at the end of every page with real content (App.tsx
 * PageAd lists where it goes and where it is left off).
 *
 * - "off" (default): renders nothing.
 * - "preview": an inert, labeled placeholder; no Google code or request.
 * - "live": Google's responsive <ins class="adsbygoogle"> unit, but only when
 *   every gate in liveAdConfig passed. On mount, startLiveAd checks real TCF
 *   consent before loading Google's script and requesting the ad; without
 *   consent nothing loads. The <ins> alone makes no request.
 *
 * Written with createElement (no JSX) so Node's test runner can render it.
 */
import { createElement, useEffect, useRef, useState } from 'react';
import type { AdSlotMode, LiveAdConfig, LiveAdDecision } from './adsense.ts';
import { startLiveAd, type AdsDocument, type AdsWindow } from './adsenseLoader.ts';

export const AD_PREVIEW_LABEL = 'Advertisement · preview';
export const AD_PREVIEW_TEXT =
  'An ad would appear here once Google approves the site and the owner turns ads on. No ad or Google code is loaded.';

function LiveAdUnit({ config }: { config: LiveAdConfig }) {
  const ref = useRef<HTMLElement | null>(null);
  // 'checking' until consent is known; the label shows only once requested.
  const [status, setStatus] = useState<'checking' | 'requested' | 'blocked'>('checking');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let active = true;
    startLiveAd({
      win: window as unknown as AdsWindow,
      doc: document as unknown as AdsDocument,
      element: element as unknown as { dataset: Record<string, string | undefined> },
      config,
    })
      .then((outcome) => {
        if (active) setStatus(outcome.status === 'blocked' ? 'blocked' : 'requested');
      })
      .catch(() => {
        if (active) setStatus('blocked');
      });
    return () => {
      active = false;
    };
  }, [config]);
  if (status === 'blocked') return null;
  return createElement(
    'aside',
    { className: 'ad-slot live', 'aria-label': 'Advertisement', 'data-testid': 'ad-slot-live' },
    status === 'requested' ? createElement('span', { className: 'ad-slot-label' }, 'Advertisement') : null,
    createElement('ins', {
      ref,
      className: 'adsbygoogle',
      style: { display: 'block' },
      'data-ad-client': config.client,
      'data-ad-slot': config.adSlot,
      'data-ad-format': 'auto',
      'data-full-width-responsive': 'true',
      'data-tag-for-age-treatment': config.ageTag,
    }),
  );
}

export function PageAdSlot({ mode, live }: { mode: AdSlotMode; live?: LiveAdDecision }) {
  if (mode === 'preview') {
    return createElement(
      'aside',
      { className: 'ad-slot preview', 'aria-label': 'Advertisement preview', 'data-testid': 'ad-slot-preview' },
      createElement('span', { className: 'ad-slot-label' }, AD_PREVIEW_LABEL),
      createElement('p', { className: 'ad-slot-text' }, AD_PREVIEW_TEXT),
    );
  }
  if (mode === 'live' && live?.ok) return createElement(LiveAdUnit, { config: live.config });
  // Live but blocked by config, or off: render nothing (fail closed).
  return null;
}
