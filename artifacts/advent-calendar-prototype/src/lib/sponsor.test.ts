import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sponsorDisplay } from './sponsor.ts';

describe('sponsorDisplay', () => {
  it('shows nothing when the slot is off', () => {
    assert.equal(sponsorDisplay(null), null);
    assert.equal(sponsorDisplay(undefined), null);
    assert.equal(sponsorDisplay({ label: 'Sponsored', text: '  ', url: null, preview: false }), null);
  });

  it('labels the preview and gives it no link', () => {
    const view = sponsorDisplay({ label: 'Sponsor preview', text: 'Sample', url: 'https://x.example', preview: true });
    assert.deepEqual(view, { label: 'Sponsor preview', text: 'Sample', href: null, preview: true });
  });

  it('shows a real sponsor with its https link', () => {
    assert.deepEqual(
      sponsorDisplay({ label: 'Sponsored', text: 'Winter books', url: 'https://shop.example/winter', preview: false }),
      { label: 'Sponsored', text: 'Winter books', href: 'https://shop.example/winter', preview: false },
    );
  });

  it('never links anything but https', () => {
    for (const url of ['http://shop.example', 'javascript:alert(1)', 'not a url']) {
      assert.equal(sponsorDisplay({ label: 'Sponsored', text: 'Hi', url, preview: false })?.href, null, url);
    }
  });

  it('always has a label', () => {
    assert.equal(sponsorDisplay({ label: ' ', text: 'Hi', url: null, preview: false })?.label, 'Sponsored');
  });
});
