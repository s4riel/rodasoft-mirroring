import { signal } from '@angular/core';

/** A stand-in for `AuthService` in the sign-in page specs: every call is a jest mock. */
export function fakeAuth(over: Record<string, unknown> = {}) {
  return {
    login: jest.fn().mockResolvedValue(undefined),
    googleLoginUrl: () => '/api/v1/auth/google?company=rodalaser',
    exchangeGoogleCode: jest.fn().mockResolvedValue(undefined),
    user: signal({ id: 'u1', email: 'ana@x.test', name: 'Ana', avatarUrl: null }),
    ...over,
  };
}

/** Lets pending promises and timers run, then renders: `whenStable` alone does not wait for plain promises in these specs. */
export async function settle(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }): Promise<void> {
  await fixture.whenStable();
  await new Promise<void>((resolve) => setTimeout(resolve));
  fixture.detectChanges();
}
