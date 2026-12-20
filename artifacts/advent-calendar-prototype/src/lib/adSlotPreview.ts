/**
 * The one planned AdSense slot, under the shared calendar overview.
 *
 * Only an inert preview exists: a labeled placeholder with no Google code,
 * no <ins class="adsbygoogle">, no script, image or link, so it makes no
 * network request. "off" (the default) renders nothing at all. Live serving
 * waits on Google's approval and the owner's consent and age-treatment
 * decisions (docs/advent-calendar-product-design.md "Google AdSense").
 *
 * Written with createElement (no JSX) so Node's test runner can render it.
 */
import { createElement } from 'react';
import type { AdSlotMode } from './adsense.ts';

export const AD_PREVIEW_LABEL = 'Advertisement · preview';
export const AD_PREVIEW_TEXT =
  'An ad would appear here once Google approves the site and the owner turns ads on. No ad or Google code is loaded.';

export function SharedAdSlot({ mode }: { mode: AdSlotMode }) {
  if (mode !== 'preview') return null;
  return createElement(
    'aside',
    { className: 'ad-slot preview', 'aria-label': 'Advertisement preview', 'data-testid': 'ad-slot-preview' },
    createElement('span', { className: 'ad-slot-label' }, AD_PREVIEW_LABEL),
    createElement('p', { className: 'ad-slot-text' }, AD_PREVIEW_TEXT),
  );
}
