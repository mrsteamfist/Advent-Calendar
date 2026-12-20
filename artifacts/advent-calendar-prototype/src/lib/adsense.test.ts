import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adSlotMode,
  adsenseBuildConfig,
  adsenseVerificationPlugin,
  adsTxtContent,
  parsePublisherId,
  verificationMetaTag,
  withVerificationTag,
} from './adsense.ts';

// A made-up, correctly shaped ID: not a real account.
const FAKE = 'ca-pub-0000000000000000';
const html = '<!doctype html><html><head>\n    <title>My Advent Calendar</title>\n  </head><body></body></html>';

describe('publisher ID', () => {
  it('is optional', () => {
    assert.equal(parsePublisherId(undefined), null);
    assert.equal(parsePublisherId('  '), null);
  });

  it('accepts ca-pub- or pub- plus 16 digits', () => {
    assert.deepEqual(parsePublisherId(FAKE), { client: FAKE, pub: 'pub-0000000000000000' });
    assert.deepEqual(parsePublisherId(' pub-0000000000000000 '), { client: FAKE, pub: 'pub-0000000000000000' });
  });

  it('rejects anything else instead of shipping a broken tag', () => {
    for (const bad of ['ca-pub-123', 'ca-pub-00000000000000000', 'pub-abcdabcdabcdabcd', 'ca-pub-0000000000000000"><script>', 'google.com, pub-0000000000000000']) {
      assert.throws(() => parsePublisherId(bad), /ca-pub- followed by 16 digits/, bad);
    }
  });
});

describe('build config', () => {
  it('is off by default', () => {
    assert.deepEqual(adsenseBuildConfig({}), { publisher: null, adsTxt: false });
  });

  it('emits ads.txt only when asked and an ID is set', () => {
    assert.equal(adsenseBuildConfig({ ADSENSE_PUBLISHER_ID: FAKE }).adsTxt, false);
    assert.equal(adsenseBuildConfig({ ADSENSE_PUBLISHER_ID: FAKE, ADSENSE_ADS_TXT: 'on' }).adsTxt, true);
    assert.throws(() => adsenseBuildConfig({ ADSENSE_ADS_TXT: 'on' }), /needs ADSENSE_PUBLISHER_ID/);
    assert.throws(() => adsenseBuildConfig({ ADSENSE_PUBLISHER_ID: FAKE, ADSENSE_ADS_TXT: 'yes' }), /"on" or "off"/);
  });
});

describe('verification', () => {
  it('uses the meta tag format from AdSense Help', () => {
    assert.equal(verificationMetaTag(parsePublisherId(FAKE)!), '<meta name="google-adsense-account" content="ca-pub-0000000000000000">');
  });

  it('puts the tag in <head>, and adds nothing without an ID', () => {
    const out = withVerificationTag(html, parsePublisherId(FAKE));
    assert.match(out, /<meta name="google-adsense-account" content="ca-pub-0000000000000000">\n  <\/head>/);
    assert.equal(withVerificationTag(html, null), html);
  });

  it('writes the ads.txt line from AdSense Help', () => {
    assert.equal(adsTxtContent(parsePublisherId(FAKE)!), 'google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0\n');
  });
});

describe('Vite plugin', () => {
  const run = (env: Record<string, string>) => {
    const plugin = adsenseVerificationPlugin(env);
    const emitted: { fileName: string; source: string }[] = [];
    plugin.generateBundle.call({ emitFile: (f) => emitted.push(f) });
    return { html: plugin.transformIndexHtml(html), emitted };
  };

  it('changes nothing and emits nothing by default', () => {
    assert.deepEqual(run({}), { html, emitted: [] });
  });

  it('adds only the meta tag with an ID, and ads.txt only when enabled', () => {
    const withId = run({ ADSENSE_PUBLISHER_ID: FAKE });
    assert.match(withId.html, /google-adsense-account/);
    assert.deepEqual(withId.emitted, []);
    const withAdsTxt = run({ ADSENSE_PUBLISHER_ID: FAKE, ADSENSE_ADS_TXT: 'on' });
    assert.deepEqual(withAdsTxt.emitted.map((f) => f.fileName), ['ads.txt']);
  });

  it('never adds Google script or ad code', () => {
    const { html: out, emitted } = run({ ADSENSE_PUBLISHER_ID: FAKE, ADSENSE_ADS_TXT: 'on' });
    for (const text of [out, ...emitted.map((f) => f.source)]) {
      assert.doesNotMatch(text, /<script|adsbygoogle|googlesyndication|pagead/);
    }
  });
});

describe('ad slot mode', () => {
  it('is off unless explicitly "preview"; there is no live mode', () => {
    assert.equal(adSlotMode(undefined), 'off');
    assert.equal(adSlotMode(''), 'off');
    assert.equal(adSlotMode('preview'), 'preview');
    assert.equal(adSlotMode(' Preview '), 'preview');
    for (const value of ['live', 'on', 'true', 'auto']) assert.equal(adSlotMode(value), 'off', value);
  });
});
