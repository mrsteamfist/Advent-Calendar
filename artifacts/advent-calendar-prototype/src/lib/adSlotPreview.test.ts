import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AD_PREVIEW_LABEL, PageAdSlot } from './adSlotPreview.ts';
import { liveAdConfig } from './adsense.ts';

const render = (mode: 'off' | 'preview' | 'live', live?: ReturnType<typeof liveAdConfig>) =>
  renderToStaticMarkup(createElement(PageAdSlot, { mode, live }));

const allowedEnv = {
  VITE_ADSENSE_SLOT: 'live',
  VITE_ADSENSE_CLIENT: 'ca-pub-0000000000000000',
  VITE_ADSENSE_AD_SLOT_ID: '0123456789',
  VITE_ADSENSE_SITE_APPROVED: 'yes',
  VITE_ADSENSE_AGE_TREATMENT: 'teen',
  VITE_ADSENSE_CONSENT: 'tcf',
};

describe('PageAdSlot', () => {
  it('renders nothing when off (the default)', () => {
    assert.equal(render('off'), '');
  });

  it('renders a labeled, inert placeholder in preview', () => {
    const html = render('preview');
    assert.match(html, /^<aside class="ad-slot preview" aria-label="Advertisement preview"/);
    assert.ok(html.includes(AD_PREVIEW_LABEL.replace('·', '·')));
  });

  it('loads nothing: no Google code, ad element, script, image, frame or URL', () => {
    const html = render('preview');
    assert.doesNotMatch(html, /adsbygoogle|googlesyndication|pagead|doubleclick|<script|<ins|<iframe|<img|src=|href=|https?:\/\//i);
  });
});

describe('PageAdSlot live', () => {
  it('renders nothing when live is blocked by config (fail closed)', () => {
    assert.equal(render('live', liveAdConfig({ VITE_ADSENSE_SLOT: 'live' })), '');
    assert.equal(render('live', undefined), '');
    assert.equal(render('live', liveAdConfig({ ...allowedEnv, VITE_ADSENSE_SITE_APPROVED: '' })), '');
  });

  it('renders Google\'s responsive unit with every gate passed, without any script', () => {
    const html = render('live', liveAdConfig(allowedEnv));
    assert.match(html, /<ins class="adsbygoogle" style="display:block"/);
    for (const attr of [
      'data-ad-client="ca-pub-0000000000000000"',
      'data-ad-slot="0123456789"',
      'data-ad-format="auto"',
      'data-full-width-responsive="true"',
      'data-tag-for-age-treatment="2"',
    ]) {
      assert.ok(html.includes(attr), attr);
    }
    // The loader is added only after consent, by an effect; never in markup.
    assert.doesNotMatch(html, /<script|googlesyndication|src=/);
    assert.doesNotMatch(html, /Advertisement<\/span>/, 'label waits until an ad is requested');
  });
});

describe('placement', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const fn = (name: string) => {
    const start = app.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const next = app.indexOf('\nfunction ', start + 1);
    return app.slice(start, next === -1 ? undefined : next);
  };

  // Every page that shows real content gets the slot; screens without
  // publisher content (AdSense policy) don't.
  const contentPages = [
    'HomePage', 'Dashboard', 'Generator', 'TutorialCalendarPage', 'TutorialDayEntry',
    'CalendarPage', 'CalendarDayEntry', 'SharedCalendarPage', 'SharedDayEntry',
  ];
  const noAdScreens = [
    'SignInPage', 'SignUpPage', 'AuthPage', 'NotFound', 'LoadingPage', 'SignInRequired', 'Shell', 'Header',
  ];

  it('renders the slot through one PageAd helper with the gated config', () => {
    assert.equal(app.split('<PageAdSlot').length - 1, 1, 'one PageAdSlot, inside PageAd');
    assert.ok(fn('PageAd').includes('<PageAdSlot mode={AD_SLOT_MODE} live={LIVE_AD} />'));
  });

  it('appears on every content page', () => {
    for (const page of contentPages) assert.ok(fn(page).includes('<PageAd />'), `on ${page}`);
  });

  it('stays below the sponsor slot on the shared calendar overview', () => {
    const overview = fn('SharedCalendarPage');
    assert.ok(overview.indexOf('<SponsorSlot') < overview.indexOf('<PageAd />'));
  });

  it('is left off screens without content: auth, 404, loading, errors', () => {
    for (const screen of noAdScreens) {
      if (app.includes(`function ${screen}(`)) assert.ok(!fn(screen).includes('PageAd'), `not on ${screen}`);
    }
  });

  it('is only in the content render of each page, never its early returns', () => {
    // Early returns (loading, errors, sign-in required, locked days) come
    // before the final return; the slot sits only in the last one, except
    // the Generator's Day 1 preview step, which is content too.
    for (const page of contentPages) {
      const body = fn(page);
      const lastReturn = body.lastIndexOf('\n  return ');
      const before = body.slice(0, lastReturn);
      if (page === 'Generator') {
        assert.equal(before.split('<PageAd />').length - 1, 1, 'Generator preview step');
        assert.ok(before.includes('{preview.data && <PageAd />}'), 'only once the preview loaded');
      } else {
        assert.ok(!before.includes('<PageAd />'), `${page}: not in early returns`);
      }
    }
  });

  it('never ships Google ad code in the app source', () => {
    assert.doesNotMatch(app, /adsbygoogle|googlesyndication|pagead2/);
  });

  it('loads Google code only through the slot', () => {
    const libDir = new URL('./', import.meta.url);
    const importers = readdirSync(libDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .filter((f) => readFileSync(new URL(f, libDir), 'utf8').includes("from './adsenseLoader"));
    assert.deepEqual(importers, ['adSlotPreview.ts']);
    assert.doesNotMatch(app, /adsenseLoader/);
    assert.equal(app.split('<PageAdSlot').length - 1, 1);
  });

  it('never enables Auto ads or page-level ads', () => {
    const lib = ['adsense.ts', 'adsenseLoader.ts', 'adSlotPreview.ts']
      .map((f) => readFileSync(new URL(f, new URL('./', import.meta.url)), 'utf8'))
      .join('\n');
    assert.doesNotMatch(lib, /enable_page_level_ads|overlays|google_ad_client/);
  });
});
