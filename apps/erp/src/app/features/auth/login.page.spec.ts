import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { fakeAuth, settle } from './auth-testing';
import { LoginPage } from './login.page';

const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('LoginPage', () => {
  async function open(auth = fakeAuth(), inputs: Record<string, string> = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AuthService, useValue: auth }] });
    const fixture = TestBed.createComponent(LoginPage);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const submit = async () => {
      el.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit'));
      await settle(fixture);
    };
    return { fixture, el, auth, type, submit };
  }

  it('shows the Google button first, with the brand mark', async () => {
    const { el } = await open();
    expect(text(el)).toContain('Continuar con Google');
    expect(el.querySelector('a[href*="/auth/google"] rs-icon')).not.toBeNull();
    expect(el.querySelector('a[href*="/auth/google"]')!.compareDocumentPosition(el.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('always shows the e-mail form under "Acceso de administradores", after Google', async () => {
    const { el } = await open();
    expect(text(el)).toContain('Acceso de administradores');
    expect(el.querySelector('[data-testid="password-form"]')).not.toBeNull();
    expect(text(el)).not.toContain('¿Olvidaste tu contraseña?');
    expect(text(el)).not.toContain('Acceso de desarrollo');
  });

  it('shows and hides the password with the icon button', async () => {
    const { fixture, el } = await open();
    const input = el.querySelector<HTMLInputElement>('#password')!;
    expect(input.type).toBe('password');
    el.querySelector<HTMLButtonElement>('[data-testid="toggle-password"]')!.click();
    fixture.detectChanges();
    expect(input.type).toBe('text');
    expect(el.querySelector('[data-testid="toggle-password"]')!.getAttribute('aria-label')).toBe('Ocultar contraseña');
  });

  it.each([
    [403, 'PASSWORD_LOGIN_ADMIN_ONLY', 'El ingreso con contraseña es solo para administradores. Usa «Continuar con Google».'],
    [429, 'ACCOUNT_LOCKED', 'Demasiados intentos fallidos. Espera unos minutos o pide a un administrador que te desbloquee.'],
  ])('shows the Spanish message of %s %s', async (status, code, message) => {
    const auth = fakeAuth({ login: jest.fn().mockRejectedValue(new HttpErrorResponse({ status, error: { code, message: 'x' } })) });
    const { el, type, submit } = await open(auth);
    type('email', 'ana@x.test');
    type('password', 'Clave.12345');
    await submit();
    expect(text(el.querySelector('[data-testid="login-error"]')!)).toBe(message);
  });

  it('asks for both fields before calling the API', async () => {
    const { el, auth, submit } = await open();
    await submit();
    expect(auth.login).not.toHaveBeenCalled();
    expect(text(el)).toContain('Ingresa tu correo');
    expect(text(el)).toContain('Ingresa tu contraseña');
  });

  it('signs in and goes to the return address', async () => {
    const { fixture, auth, type, submit } = await open(fakeAuth(), { returnUrl: '/sales' });
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    type('email', 'ana@x.test');
    type('password', 'Clave.12345');
    await submit();
    expect(auth.login).toHaveBeenCalledWith('ana@x.test', 'Clave.12345');
    expect(navigate).toHaveBeenCalledWith('/sales');
    expect(fixture.nativeElement.querySelector('[data-testid="login-error"]')).toBeNull();
  });

  it('shows the Spanish message of a wrong password', async () => {
    const auth = fakeAuth({ login: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 401, error: { code: 'INVALID_CREDENTIALS', message: 'x' } })) });
    const { el, type, submit } = await open(auth);
    type('email', 'ana@x.test');
    type('password', 'mala');
    await submit();
    expect(text(el.querySelector('[data-testid="login-error"]')!)).toBe('Correo o contraseña incorrectos.');
  });

  it('shows the error that came back from Google in the query string', async () => {
    const { el } = await open(fakeAuth(), { error: 'GOOGLE_CANCELLED' });
    expect(el.querySelector('[data-testid="login-error"]')).not.toBeNull();
  });
});
