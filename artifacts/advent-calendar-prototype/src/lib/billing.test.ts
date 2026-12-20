import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BILLING_TERMS,
  billingCardView,
  billingUiEnabled,
  checkoutReturn,
  ExtraCalendarCard,
  type BillingStatus,
} from './billing.ts';

const none: BillingStatus = {
  priceLabel: '$1 USD per month',
  subscription: null,
  extraCalendars: { available: 0, expiresAt: null },
  canSubscribe: true,
  canManage: false,
};

const active: BillingStatus = {
  ...none,
  subscription: { status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: '2027-01-19T12:00:00.000Z' },
  extraCalendars: { available: 1, expiresAt: '2027-01-19T12:00:00.000Z' },
  canSubscribe: false,
  canManage: true,
};

const render = (status: BillingStatus | null, extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ExtraCalendarCard, { status, onSubscribe() {}, onManage() {}, ...extra }));

describe('billing UI gate', () => {
  it('is off unless VITE_BILLING_UI is exactly "on"', () => {
    assert.equal(billingUiEnabled({}), false);
    assert.equal(billingUiEnabled({ VITE_BILLING_UI: 'true' }), false);
    assert.equal(billingUiEnabled({ VITE_BILLING_UI: 'on' }), true);
  });

  it('renders nothing without a billing status (routes off)', () => {
    assert.equal(render(null), '');
  });
});

describe('ExtraCalendarCard copy', () => {
  it('states the recurring price, one extra per paid month, no rollover and how to cancel', () => {
    const html = render(none);
    assert.match(html, /\$1 USD per month, charged every month until you cancel/);
    assert.match(html, /Each paid month adds one extra calendar \(12 or 24 days\)/);
    assert.match(html, /free calendar is always used first/);
    assert.match(html, /doesn’t roll over/);
    assert.match(html, /Cancel anytime/);
    assert.match(html, /Subscribe for \$1 USD\/month/);
    assert.doesNotMatch(html, /Manage billing or cancel<\/button>/);
    for (const term of BILLING_TERMS) assert.ok(render(active).includes(term.replace(/&/g, '&amp;')));
  });

  it('shows the active plan, the ready calendar and the manage button', () => {
    const html = render(active);
    assert.match(html, /Your plan is active: \$1 USD per month, renewing on January 19, 2027/);
    assert.match(html, /Extra calendars ready to use: 1 \(use by January 19, 2027\)/);
    assert.match(html, /data-testid="button-billing-manage"/);
    assert.doesNotMatch(html, /button-billing-subscribe/);
  });

  it('explains cancelled, failed-payment and returning-from-checkout states', () => {
    const cancelling = billingCardView({ ...active, subscription: { ...active.subscription!, cancelAtPeriodEnd: true } });
    assert.match(cancelling.status!, /cancelled and ends on January 19, 2027\. You won’t be charged again/);
    const pastDue = billingCardView({ ...active, subscription: { ...active.subscription!, status: 'past_due' }, extraCalendars: { available: 0, expiresAt: null } });
    assert.match(pastDue.status!, /last payment didn’t go through/);
    assert.equal(pastDue.extra, 'No extra calendar is ready right now.');
    const ended = billingCardView({ ...none, subscription: { status: 'canceled', cancelAtPeriodEnd: false, currentPeriodEnd: null }, canManage: true });
    assert.equal(ended.action, 'subscribe');
    assert.equal(ended.showManage, true);
    assert.equal(ended.status, null);
    assert.match(billingCardView(none, 'success').notice!, /as soon as Stripe confirms/);
    assert.match(billingCardView(none, 'canceled').notice!, /weren’t charged/);
  });

  it('reads only known checkout return values', () => {
    assert.equal(checkoutReturn('?billing=success'), 'success');
    assert.equal(checkoutReturn('?billing=canceled'), 'canceled');
    assert.equal(checkoutReturn('?billing=<script>'), null);
    assert.equal(checkoutReturn(''), null);
  });
});
