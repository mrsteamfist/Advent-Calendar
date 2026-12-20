import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AD_PREVIEW_LABEL, SharedAdSlot } from './adSlotPreview.ts';

const render = (mode: 'off' | 'preview') => renderToStaticMarkup(createElement(SharedAdSlot, { mode }));

describe('SharedAdSlot', () => {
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

describe('placement', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const fn = (name: string) => {
    const start = app.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const next = app.indexOf('\nfunction ', start + 1);
    return app.slice(start, next === -1 ? undefined : next);
  };

  it('appears once, on the shared calendar overview only, below the sponsor slot', () => {
    assert.equal(app.split('<SharedAdSlot').length - 1, 1, 'exactly one placement');
    const overview = fn('SharedCalendarPage');
    assert.ok(overview.includes('<SharedAdSlot mode={AD_SLOT_MODE} />'));
    assert.ok(overview.indexOf('<SponsorSlot') < overview.indexOf('<SharedAdSlot'), 'below the sponsor slot');
    for (const other of ['SharedDayEntry', 'CalendarPage', 'CalendarDayEntry', 'Dashboard', 'Generator']) {
      if (app.includes(`function ${other}(`)) assert.ok(!fn(other).includes('SharedAdSlot'), `not on ${other}`);
    }
  });

  it('never ships Google ad code in the app source', () => {
    assert.doesNotMatch(app, /adsbygoogle|googlesyndication|pagead2/);
  });
});
