import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { AccessPendingPage } from './access-pending.page';
import { fakeAuth } from './auth-testing';

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('AccessPendingPage (HU-BC-14)', () => {
  function open(error?: string) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AuthService, useValue: fakeAuth() }] });
    const fixture = TestBed.createComponent(AccessPendingPage);
    if (error) fixture.componentRef.setInput('error', error);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('tells a pending person that an administrator must enable the account', () => {
    const el = open('ACCESS_PENDING');
    expect(text(el.querySelector('[data-testid="access-message"]'))).toBe('Tu solicitud de acceso fue enviada. Un administrador debe habilitar tu cuenta y asignarte un rol.');
  });

  it('explains the pending request when no code is given', () => {
    expect(text(open().querySelector('[data-testid="access-message"]'))).toContain('Un administrador debe habilitar tu cuenta');
  });

  it('tells a rejected person to contact the administrator', () => {
    const el = open('ACCESS_REJECTED');
    expect(text(el.querySelector('[data-testid="access-message"]'))).toBe('Tu solicitud fue rechazada. Contacta al administrador.');
    expect(text(el.querySelector('[data-testid="access-title"]'))).toBe('Solicitud rechazada');
  });

  it('shows the message of a refusal such as too many pending requests', () => {
    const el = open('TOO_MANY_PENDING_REQUESTS');
    expect(text(el.querySelector('[data-testid="access-message"]'))).toContain('demasiadas solicitudes pendientes');
  });

  it('offers to try again with Google and to go back to the sign-in', () => {
    const el = open('ACCESS_PENDING');
    expect(el.querySelector('a[data-testid="retry-google"]')?.getAttribute('href')).toContain('/auth/google');
    expect(text(el.querySelector('a[data-testid="retry-google"]'))).toBe('Volver a intentar');
    expect(text(el)).toContain('Volver al inicio de sesión');
    expect(el.querySelector('a[href="/login"]')).not.toBeNull();
  });
});
