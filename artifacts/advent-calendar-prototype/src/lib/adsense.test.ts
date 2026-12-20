import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adSlotMode,
  adsenseBuildConfig,
  liveAdConfig,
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
  it('is off unless explicitly "preview" or "live"', () => {
    assert.equal(adSlotMode(undefined), 'off');
    assert.equal(adSlotMode(''), 'off');
    assert.equal(adSlotMode('preview'), 'preview');
    assert.equal(adSlotMode(' Preview '), 'preview');
    assert.equal(adSlotMode('live'), 'live');
    for (const value of ['on', 'true', 'auto', 'auto-ads']) assert.equal(adSlotMode(value), 'off', value);
  });
});

describe('live ad gates (fail closed)', () => {
  const allowed = {
    VITE_ADSENSE_SLOT: 'live',
    VITE_ADSENSE_CLIENT: FAKE,
    VITE_ADSENSE_AD_SLOT_ID: '0123456789',
    VITE_ADSENSE_SITE_APPROVED: 'yes',
    VITE_ADSENSE_AGE_TREATMENT: 'child',
    VITE_ADSENSE_CONSENT: 'tcf',
  };
  const blocksFor = (env: Record<string, string | undefined>) => {
    const decision = liveAdConfig(env);
    return decision.ok ? [] : decision.blocks;
  };

  it('blocks everything by default', () => {
    assert.deepEqual(blocksFor({}), [
      'not_live_mode',
      'publisher_id_missing',
      'ad_slot_id_missing',
      'site_not_approved',
      'age_treatment_missing',
      'consent_mode_missing',
    ]);
  });

  it('passes only when every gate is explicitly set', () => {
    assert.deepEqual(liveAdConfig(allowed), {
      ok: true,
      config: { client: FAKE, adSlot: '0123456789', ageTag: '1', consent: 'tcf' },
    });
  });

  it('blocks each missing or invalid setting on its own', () => {
    const cases: [Partial<typeof allowed> & Record<string, string | undefined>, string][] = [
      [{ VITE_ADSENSE_SLOT: 'preview' }, 'not_live_mode'],
      [{ VITE_ADSENSE_SLOT: undefined }, 'not_live_mode'],
      [{ VITE_ADSENSE_CLIENT: undefined }, 'publisher_id_missing'],
      [{ VITE_ADSENSE_CLIENT: 'ca-pub-123' }, 'publisher_id_invalid'],
      [{ VITE_ADSENSE_AD_SLOT_ID: undefined }, 'ad_slot_id_missing'],
      [{ VITE_ADSENSE_AD_SLOT_ID: '5678' }, 'ad_slot_id_invalid'],
      [{ VITE_ADSENSE_AD_SLOT_ID: '01234567890' }, 'ad_slot_id_invalid'],
      [{ VITE_ADSENSE_AD_SLOT_ID: 'abcdefghij' }, 'ad_slot_id_invalid'],
      [{ VITE_ADSENSE_SITE_APPROVED: undefined }, 'site_not_approved'],
      [{ VITE_ADSENSE_SITE_APPROVED: 'true' }, 'site_not_approved'],
      [{ VITE_ADSENSE_AGE_TREATMENT: undefined }, 'age_treatment_missing'],
      [{ VITE_ADSENSE_AGE_TREATMENT: 'kids' }, 'age_treatment_invalid'],
      [{ VITE_ADSENSE_CONSENT: undefined }, 'consent_mode_missing'],
      [{ VITE_ADSENSE_CONSENT: 'none' }, 'consent_mode_unsupported'],
      [{ VITE_ADSENSE_CONSENT: 'assume-granted' }, 'consent_mode_unsupported'],
    ];
    for (const [override, block] of cases) {
      assert.deepEqual(blocksFor({ ...allowed, ...override }), [block], JSON.stringify(override));
    }
  });

  it('maps the age decision to Google\'s tag values', () => {
    for (const [age, tag] of [['child', '1'], ['teen', '2'], ['none', '0']] as const) {
      const decision = liveAdConfig({ ...allowed, VITE_ADSENSE_AGE_TREATMENT: age });
      assert.equal(decision.ok && decision.config.ageTag, tag, age);
    }
  });

  it('gets the client from ADSENSE_PUBLISHER_ID via the build plugin, never a literal', () => {
    const plugin = adsenseVerificationPlugin({ ADSENSE_PUBLISHER_ID: FAKE });
    assert.deepEqual(plugin.config(), { define: { 'import.meta.env.VITE_ADSENSE_CLIENT': JSON.stringify(FAKE) } });
    assert.deepEqual(adsenseVerificationPlugin({}).config(), { define: { 'import.meta.env.VITE_ADSENSE_CLIENT': '""' } });
  });
});
