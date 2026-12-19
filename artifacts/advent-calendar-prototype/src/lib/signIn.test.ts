import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnTo, signInButtons } from './signIn.ts';

const all = [
  { id: 'apple', label: 'Apple', loginUrl: '/api/auth/apple/login' },
  { id: 'google', label: 'Google', loginUrl: '/api/auth/google/login' },
  { id: 'replit', label: 'Replit', loginUrl: '/api/login' },
];

describe('signInButtons', () => {
  it('shows Replit first, then Google, then Apple', () => {
    assert.deepEqual(signInButtons(all, '/dashboard').map((b) => b.text), [
      'Sign in with Replit',
      'Continue with Google',
      'Sign in with Apple',
    ]);
  });

  it('shows only configured providers', () => {
    assert.deepEqual(signInButtons([all[2]], '/dashboard').map((b) => b.id), ['replit']);
    assert.deepEqual(signInButtons([], '/dashboard'), []);
  });

  it('keeps Replit as the existing /api/login flow', () => {
    const [replit] = signInButtons([all[2]], '/calendar/abc');
    assert.equal(replit.href, '/api/login?returnTo=%2Fcalendar%2Fabc');
    assert.equal(replit.variant, 'primary');
  });

  it('styles Apple per its guidelines', () => {
    assert.equal(signInButtons([all[0]], '/').find((b) => b.id === 'apple')?.variant, 'apple');
  });

  it('ignores unknown providers and off-site login URLs', () => {
    assert.deepEqual(
      signInButtons([{ id: 'other', label: 'X', loginUrl: '/api/x' }, { id: 'google', label: 'G', loginUrl: 'https://evil.example/login' }], '/'),
      [],
    );
  });
});

describe('safeReturnTo', () => {
  it('allows only same-site paths', () => {
    assert.equal(safeReturnTo('/calendar/1'), '/calendar/1');
    for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined]) {
      assert.equal(safeReturnTo(bad), '/dashboard', String(bad));
    }
  });
});
