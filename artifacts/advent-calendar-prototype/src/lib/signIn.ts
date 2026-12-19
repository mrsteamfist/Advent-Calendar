/**
 * Sign-in buttons for the providers the API reports as configured
 * (GET /api/auth/providers). Pure so it can be unit-tested.
 */

export type ProviderInfo = { id: string; label: string; loginUrl: string };

export type SignInButton = {
  id: string;
  text: string;
  href: string;
  /** Apple's button follows Apple's black style; the others use ours. */
  variant: 'primary' | 'outline' | 'apple';
};

const TEXT: Record<string, string> = {
  replit: 'Sign in with Replit',
  google: 'Continue with Google',
  apple: 'Sign in with Apple',
};

const ORDER = ['replit', 'google', 'apple'];

/** Only same-site paths may be a post-sign-in destination. */
export function safeReturnTo(value: string | null | undefined): string {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) ? value : '/dashboard';
}

export function signInButtons(providers: ProviderInfo[], returnTo: string): SignInButton[] {
  const back = encodeURIComponent(safeReturnTo(returnTo));
  return providers
    .filter((p) => p.id in TEXT && /^\/api\//.test(p.loginUrl))
    .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
    .map((p) => ({
      id: p.id,
      text: TEXT[p.id],
      href: `${p.loginUrl}?returnTo=${back}`,
      variant: p.id === 'replit' ? 'primary' : p.id === 'apple' ? 'apple' : 'outline',
    }));
}
