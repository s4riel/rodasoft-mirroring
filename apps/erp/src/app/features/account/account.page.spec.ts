import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AccountProfile, AccountSession } from '@rodasoft/domain';
import { AuthService } from '../../core/auth/auth.service';
import { fakeAuth, settle } from '../auth/auth-testing';
import { AccountPage } from './account.page';

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const profile = (over: Partial<AccountProfile> = {}): AccountProfile => ({
  name: 'Ana Ventas',
  email: 'ana@x.test',
  avatarUrl: null,
  hasPassword: false,
  role: { id: 'r1', name: 'Vendedor' },
  allBranches: false,
  branches: [{ id: 'b1', name: 'Casa matriz' }],
  lastLoginAt: '2026-12-01T14:00:00.000Z',
  ...over,
});
const session = (over: Partial<AccountSession>): AccountSession => ({
  id: 's1',
  device: 'Chrome · Windows',
  ip: '10.0.0.1',
  startedAt: '2026-12-01T14:00:00.000Z',
  lastActivityAt: '2026-12-01T15:00:00.000Z',
  current: true,
  ...over,
});

describe('AccountPage (HU-BC-11, 12, 14)', () => {
  async function open(me: AccountProfile = profile(), sessions: AccountSession[] = [session({}), session({ id: 's2', device: 'Firefox · Linux', current: false })]) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AuthService, useValue: fakeAuth() }] });
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/v1/account').flush(me);
    http.expectOne('/api/v1/account/sessions').flush(sessions);
    await settle(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement, http };
  }
  const type = (el: HTMLElement, id: string, value: string) => {
    const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const click = async (fixture: Parameters<typeof settle>[0], el: HTMLElement, testId: string) => {
    el.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
    await settle(fixture);
  };

  it('shows the profile with the e-mail read-only and the sessions with "Este dispositivo"', async () => {
    const { el } = await open();
    expect(text(el.querySelector('[data-testid="account-email"]'))).toBe('ana@x.test');
    expect(el.querySelector('#account-email')).toBeNull();
    expect(text(el)).toContain('Vendedor');
    expect(text(el)).toContain('Casa matriz');
    expect(text(el)).toContain('Chrome · Windows');
    expect(text(el.querySelector('[data-testid="session-current"]'))).toBe('Este dispositivo');
    expect(el.querySelector('[data-testid="session-close-s1"]')).toBeNull();
    expect(el.querySelector('[data-testid="session-close-s2"]')).not.toBeNull();
  });

  it('saves only the name', async () => {
    const { fixture, el, http } = await open();
    type(el, 'account-name', 'Ana María');
    await click(fixture, el, 'account-name-save');
    const request = http.expectOne('/api/v1/account');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ name: 'Ana María' });
    request.flush(profile({ name: 'Ana María' }));
  });

  it('a person without a password sees how they sign in and no password section', async () => {
    const { el } = await open();
    expect(text(el.querySelector('[data-testid="account-signin"]'))).toBe('Google (correo)');
    expect(el.querySelector('[data-testid="password-section"]')).toBeNull();
    expect(el.querySelector('[data-testid="account-google-link"]')).toBeNull();
  });

  it('a person with a password changes it with the current one, after the form checks', async () => {
    const { fixture, el, http } = await open(profile({ hasPassword: true }));
    expect(text(el.querySelector('[data-testid="account-signin"]'))).toBe('Google o correo y contraseña');
    await click(fixture, el, 'password-save');
    expect(text(el)).toContain('Ingresa tu contraseña actual.');
    type(el, 'account-current', 'Clave.12345');
    type(el, 'account-new', 'corta');
    type(el, 'account-repeat', 'otra');
    await click(fixture, el, 'password-save');
    expect(text(el)).toContain('Usa al menos 10 caracteres, con letras y números.');
    expect(text(el)).toContain('Las contraseñas no coinciden.');
    http.expectNone('/api/v1/account/password');

    type(el, 'account-new', 'NuevaClave.678');
    type(el, 'account-repeat', 'NuevaClave.678');
    await click(fixture, el, 'password-save');
    const request = http.expectOne('/api/v1/account/password');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ currentPassword: 'Clave.12345', newPassword: 'NuevaClave.678' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/v1/account/sessions').flush([session({})]);
  });

  it('shows the Spanish message when the current password is wrong', async () => {
    const { fixture, el, http } = await open(profile({ hasPassword: true }));
    type(el, 'account-current', 'incorrecta1');
    type(el, 'account-new', 'NuevaClave.678');
    type(el, 'account-repeat', 'NuevaClave.678');
    await click(fixture, el, 'password-save');
    http.expectOne('/api/v1/account/password').flush({ code: 'INVALID_CURRENT_PASSWORD', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);
    expect(text(el.querySelector('[data-testid="password-error"]'))).toBe('La contraseña actual no es correcta.');
  });

  it('shows a dash instead of the role while there is none', async () => {
    const { el } = await open(profile({ role: null }));
    expect(text(el)).toContain('Rol—');
  });

  it('closes another session and, after confirming, all the others', async () => {
    const { fixture, el, http } = await open();
    await click(fixture, el, 'session-close-s2');
    const one = http.expectOne('/api/v1/account/sessions/s2');
    expect(one.request.method).toBe('DELETE');
    one.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/v1/account/sessions').flush([session({}), session({ id: 's3', current: false })]);
    await settle(fixture);

    await click(fixture, el, 'sessions-close-others');
    expect(text(document.body)).toContain('¿Cerrar las demás sesiones?');
    document.body.querySelector<HTMLButtonElement>('[data-testid="sessions-close-others-confirm"]')!.click();
    await settle(fixture);
    const all = http.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/account/sessions');
    all.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/v1/account/sessions').flush([session({})]);
  });
});
