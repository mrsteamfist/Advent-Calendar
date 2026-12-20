import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { checkoutReturn, ExtraCalendarCard, type BillingStatus } from '@/lib/billing';

/**
 * Off unless the build sets VITE_BILLING_UI=on (same rule as
 * billingUiEnabled in lib/billing.ts). Compared literally so a build without
 * the flag leaves the billing card out of the bundle entirely.
 */
const BILLING_UI = import.meta.env.VITE_BILLING_UI === 'on';

async function billingRequest<T>(method: 'GET' | 'POST', path: string): Promise<T | null> {
  const res = await fetch(`/api/billing/${path}`, { method, credentials: 'include' });
  // 404: billing is switched off on the server, so show nothing.
  if (res.status === 404) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Payments are unavailable right now.');
  return body as T;
}

/** Only https Stripe pages are followed. */
function goToStripe(url: string) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !/(^|\.)stripe\.com$/.test(target.hostname)) {
    throw new Error('Unexpected payment page address.');
  }
  window.location.assign(target.href);
}

function BillingCardLoader() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ['billing-status'],
    queryFn: () => billingRequest<BillingStatus>('GET', 'status'),
    retry: false,
  });
  const open = (path: 'checkout' | 'portal') => async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await billingRequest<{ url: string }>('POST', path);
      if (!result) throw new Error('Payments are unavailable right now.');
      goToStripe(result.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payments are unavailable right now.');
      setBusy(false);
      void status.refetch();
    }
  };
  if (status.isError) return null;
  return <ExtraCalendarCard
    status={status.data ?? null}
    returned={checkoutReturn(window.location.search)}
    busy={busy}
    error={error}
    onSubscribe={open('checkout')}
    onManage={open('portal')}
  />;
}

export function BillingSection() {
  return BILLING_UI ? <BillingCardLoader /> : null;
}
