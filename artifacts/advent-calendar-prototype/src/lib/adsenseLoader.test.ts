import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADSENSE_SCRIPT_ID,
  adsenseScriptSrc,
  ensureAdsenseScript,
  requestAd,
  startLiveAd,
  waitForTcfConsent,
  type AdsDocument,
  type AdsWindow,
  type TcData,
} from './adsenseLoader.ts';
import type { LiveAdConfig } from './adsense.ts';

const FAKE = 'ca-pub-0000000000000000';
const config: LiveAdConfig = { client: FAKE, adSlot: '0123456789', ageTag: '1', consent: 'tcf' };

/** A fake document: records appended nodes; nothing is ever fetched. */
function mockDocument(existing: { id?: string; src?: string }[] = []) {
  const appended: Record<string, string | boolean>[] = [];
  const nodes = [...existing];
  const doc: AdsDocument = {
    getElementById: (id) => nodes.find((n) => n.id === id) ?? null,
    querySelector: (selector) => {
      const prefix = /^script\[src\^="(.+)"\]$/.exec(selector)?.[1];
      return nodes.find((n) => prefix && n.src?.startsWith(prefix)) ?? null;
    },
    createElement: () => {
      const node: Record<string, string | boolean> & { setAttribute(n: string, v: string): void } = {
        id: '',
        src: '',
        async: false,
        setAttribute(name: string, value: string) {
          node[name] = value;
        },
      };
      return node as never;
    },
    head: {
      appendChild: (node) => {
        appended.push(node as Record<string, string | boolean>);
        nodes.push(node as { id?: string; src?: string });
        return node;
      },
    },
  };
  return { doc, appended };
}

/** A fake window with an optional TCF CMP that emits the given events. */
function mockWindow(events?: TcData[], options: { success?: boolean; throws?: boolean } = {}) {
  const timers: (() => void)[] = [];
  const removed: number[] = [];
  const win: AdsWindow & { fireTimers(): void } = {
    setTimeout: (handler) => {
      timers.push(handler);
      return timers.length;
    },
    clearTimeout: () => undefined,
    fireTimers: () => timers.splice(0).forEach((t) => t()),
  };
  if (events) {
    win.__tcfapi = (command, _version, callback, parameter) => {
      if (options.throws) throw new Error('CMP broke');
      if (command === 'removeEventListener') {
        removed.push(parameter as number);
        return;
      }
      for (const event of events) callback({ listenerId: 7, ...event }, options.success ?? true);
    };
  }
  return { win, removed };
}

const granted: TcData = { gdprApplies: true, eventStatus: 'useractioncomplete', purpose: { consents: { '1': true } } };

describe('waitForTcfConsent (real consent only)', () => {
  it('is unavailable without a CMP: no fallback', async () => {
    assert.equal(await waitForTcfConsent(mockWindow().win), 'unavailable');
  });

  it('is granted only with purpose 1 consent after a final answer', async () => {
    const { win, removed } = mockWindow([granted]);
    assert.equal(await waitForTcfConsent(win), 'granted');
    assert.deepEqual(removed, [7], 'stops listening');
    const loaded = mockWindow([{ ...granted, eventStatus: 'tcloaded' }]).win;
    assert.equal(await waitForTcfConsent(loaded), 'granted');
  });

  it('is denied when purpose 1 is refused or absent', async () => {
    assert.equal(await waitForTcfConsent(mockWindow([{ ...granted, purpose: { consents: { '1': false } } }]).win), 'denied');
    assert.equal(await waitForTcfConsent(mockWindow([{ gdprApplies: true, eventStatus: 'tcloaded' }]).win), 'denied');
  });

  it('is granted when the CMP says GDPR does not apply', async () => {
    assert.equal(await waitForTcfConsent(mockWindow([{ gdprApplies: false, eventStatus: 'tcloaded' }]).win), 'granted');
  });

  it('waits while the consent UI is showing, then uses the user\'s answer', async () => {
    const { win } = mockWindow([{ gdprApplies: true, eventStatus: 'cmpuishown' }, granted]);
    assert.equal(await waitForTcfConsent(win), 'granted');
  });

  it('is unavailable if the CMP never answers, fails or throws', async () => {
    const silent = mockWindow([{ gdprApplies: true, eventStatus: 'cmpuishown' }]).win;
    const pending = waitForTcfConsent(silent, 50);
    silent.fireTimers();
    assert.equal(await pending, 'unavailable');
    assert.equal(await waitForTcfConsent(mockWindow([granted], { success: false }).win), 'unavailable');
    assert.equal(await waitForTcfConsent(mockWindow([granted], { throws: true }).win), 'unavailable');
  });
});

describe('ensureAdsenseScript (official loader, once)', () => {
  it('adds the async loader exactly as AdSense documents it', () => {
    const { doc, appended } = mockDocument();
    assert.deepEqual(ensureAdsenseScript(doc, FAKE), { added: true });
    assert.equal(appended.length, 1);
    assert.equal(appended[0].src, 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-0000000000000000');
    assert.equal(appended[0].async, true);
    assert.equal(appended[0].crossorigin, 'anonymous');
    assert.equal(appended[0].id, ADSENSE_SCRIPT_ID);
    assert.equal(adsenseScriptSrc(FAKE), appended[0].src);
  });

  it('never adds it twice, or when a loader is already on the page', () => {
    const { doc, appended } = mockDocument();
    ensureAdsenseScript(doc, FAKE);
    assert.deepEqual(ensureAdsenseScript(doc, FAKE), { added: false });
    assert.equal(appended.length, 1);
    const other = mockDocument([{ src: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=x' }]);
    assert.deepEqual(ensureAdsenseScript(other.doc, FAKE), { added: false });
    assert.equal(other.appended.length, 0);
  });
});

describe('requestAd (one request per unit)', () => {
  it('pushes once per element', () => {
    const { win } = mockWindow();
    const element = { dataset: {} as Record<string, string | undefined> };
    assert.deepEqual(requestAd(win, element), { requested: true });
    assert.deepEqual(requestAd(win, element), { requested: false });
    assert.deepEqual(win.adsbygoogle, [{}]);
  });
});

describe('startLiveAd', () => {
  it('loads nothing and requests nothing without consent', async () => {
    for (const events of [undefined, [{ ...granted, purpose: { consents: { '1': false } } }]]) {
      const { win } = mockWindow(events);
      const { doc, appended } = mockDocument();
      const outcome = await startLiveAd({ win, doc, element: { dataset: {} }, config });
      assert.equal(outcome.status, 'blocked');
      assert.equal(appended.length, 0, 'no script');
      assert.equal(win.adsbygoogle, undefined, 'no ad request');
    }
  });

  it('with consent and passing config: one loader, one ad request (mocked; no network)', async () => {
    const { win } = mockWindow([granted]);
    const { doc, appended } = mockDocument();
    const element = { dataset: {} as Record<string, string | undefined> };
    assert.deepEqual(await startLiveAd({ win, doc, element, config }), { status: 'requested', scriptAdded: true });
    // A second mount (React StrictMode, re-render) is deduplicated.
    assert.deepEqual(await startLiveAd({ win, doc, element, config }), { status: 'already_requested' });
    assert.equal(appended.length, 1);
    assert.deepEqual(win.adsbygoogle, [{}]);
  });
});
