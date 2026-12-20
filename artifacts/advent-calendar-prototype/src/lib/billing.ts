/**
 * The "Extra calendars" card on the dashboard: $1 USD/month for one extra
 * calendar per paid month. Hidden unless the build sets VITE_BILLING_UI=on
 * AND the API's billing routes are on (they answer 404 otherwise), so by
 * default nothing renders and no billing request is made.
 *
 * Checkout and cancelling both happen on Stripe-hosted pages; this card
 * only links to them. Written with createElement (no JSX) so Node's test
 * runner can render it.
 */
import { createElement } from 'react';

export function billingUiEnabled(env: Record<string, string | boolean | undefined>): boolean {
  return env.VITE_BILLING_UI === 'on';
}

/** GET /api/billing/status. */
export type BillingStatus = {
  priceLabel: string;
  subscription: { status: string; cancelAtPeriodEnd: boolean; currentPeriodEnd: string | null } | null;
  extraCalendars: { available: number; expiresAt: string | null };
  canSubscribe: boolean;
  canManage: boolean;
};

export type CheckoutReturn = 'success' | 'canceled' | null;

export function checkoutReturn(search: string): CheckoutReturn {
  const value = new URLSearchParams(search).get('billing');
  return value === 'success' || value === 'canceled' ? value : null;
}

/** Plain-language terms, always shown with the subscribe button. */
export const BILLING_TERMS = [
  '$1 USD per month, charged every month until you cancel.',
  'Each paid month adds one extra calendar (12 or 24 days), on top of your one free calendar per month. Your free calendar is always used first, and extra calendars never change when your next free one unlocks.',
  'An extra calendar you don’t use expires when that paid month ends. It doesn’t roll over.',
  'Cancel anytime: choose “Manage billing or cancel” to open Stripe’s secure billing page. Cancelling stops future charges, and calendars you’ve made stay yours.',
] as const;

function day(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export type BillingCardView = {
  status: string | null;
  extra: string | null;
  notice: string | null;
  action: 'subscribe' | 'manage' | null;
  showManage: boolean;
};

export function billingCardView(status: BillingStatus, returned: CheckoutReturn = null): BillingCardView {
  const sub = status.subscription;
  const open = sub && !status.canSubscribe;
  let line: string | null = null;
  if (open && (sub.status === 'past_due' || sub.status === 'unpaid')) {
    line = 'Your last payment didn’t go through. Update your card in Manage billing. No extra calendar is added until a month is paid.';
  } else if (open && sub.cancelAtPeriodEnd) {
    line = `Your plan is cancelled and ends on ${day(sub.currentPeriodEnd) ?? 'the end of this month'}. You won’t be charged again.`;
  } else if (open && sub.status === 'active') {
    line = `Your plan is active: $1 USD per month${day(sub.currentPeriodEnd) ? `, renewing on ${day(sub.currentPeriodEnd)}` : ''}.`;
  } else if (open) {
    line = 'Your payment is being confirmed.';
  }

  const { available, expiresAt } = status.extraCalendars;
  const extra = available > 0
    ? `Extra calendars ready to use: ${available}${day(expiresAt) ? ` (use by ${day(expiresAt)})` : ''}.`
    : open ? 'No extra calendar is ready right now.' : null;

  const notice = returned === 'success'
    ? 'Thanks! Your extra calendar appears here as soon as Stripe confirms the payment, usually within a minute.'
    : returned === 'canceled' ? 'Checkout was cancelled. You weren’t charged.' : null;

  return {
    status: line,
    extra,
    notice,
    action: status.canSubscribe ? 'subscribe' : status.canManage ? 'manage' : null,
    showManage: status.canManage,
  };
}

export function ExtraCalendarCard(props: {
  status: BillingStatus | null;
  returned?: CheckoutReturn;
  busy?: boolean;
  error?: string | null;
  onSubscribe: () => void;
  onManage: () => void;
}) {
  if (!props.status) return null;
  const view = billingCardView(props.status, props.returned ?? null);
  const p = (text: string | null, className = 'body-copy') =>
    text ? createElement('p', { className }, text) : null;
  return createElement(
    'section',
    { className: 'billing-card', 'aria-labelledby': 'billing-heading', 'data-testid': 'billing-card' },
    createElement('p', { className: 'eyebrow' }, 'Want more than one?'),
    createElement('h2', { id: 'billing-heading' }, 'Extra calendars'),
    p(view.notice, 'billing-notice'),
    p(view.status),
    p(view.extra),
    createElement('ul', { className: 'billing-terms' }, ...BILLING_TERMS.map((t) => createElement('li', { key: t }, t))),
    createElement(
      'div',
      { className: 'billing-actions' },
      view.action === 'subscribe'
        ? createElement(
            'button',
            { className: 'btn', type: 'button', disabled: props.busy, onClick: props.onSubscribe, 'data-testid': 'button-billing-subscribe' },
            props.busy ? 'Opening Stripe…' : 'Subscribe for $1 USD/month',
          )
        : null,
      view.showManage
        ? createElement(
            'button',
            { className: 'btn btn-quiet', type: 'button', disabled: props.busy, onClick: props.onManage, 'data-testid': 'button-billing-manage' },
            'Manage billing or cancel',
          )
        : null,
    ),
    props.error ? createElement('div', { className: 'form-error', role: 'alert' }, props.error) : null,
  );
}
