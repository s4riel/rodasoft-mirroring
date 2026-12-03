import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AcceptInvitationPage } from './accept-invitation.page';

const text = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('AcceptInvitationPage (HU-CFG-02)', () => {
  async function open(token: string, lookup: { body: object; status?: number }) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(AcceptInvitationPage);
    fixture.componentRef.setInput('token', token);
    fixture.detectChanges();
    const request = TestBed.inject(HttpTestingController).expectOne(`/api/v1/auth/invitations/${token}`);
    if (lookup.status) request.flush(lookup.body, { status: lookup.status, statusText: 'Error' });
    else request.flush(lookup.body);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const http = () => TestBed.inject(HttpTestingController);
  afterEach(() => http().verify());

  it('welcomes the invited person and asks for a password when they have none', async () => {
    const fixture = await open('tok1', { body: { email: 'ana@x.test', name: 'Ana', companyName: 'Rodalaser', needsPassword: true } });
    const content = text(fixture.nativeElement);
    expect(content).toContain('Ana');
    expect(content).toContain('Rodalaser');
    expect(content).toContain('Crea una contraseña');
    expect(content).toContain('Continuar con Google');
  });

  it('does not ask for a password to someone who already has an account', async () => {
    const fixture = await open('tok2', { body: { email: 'ana@x.test', name: 'Ana', companyName: 'Rodalaser', needsPassword: false } });
    expect(text(fixture.nativeElement)).not.toContain('Crea una contraseña');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="invitation-accept"]')?.click();
    const request = http().expectOne('/api/v1/auth/accept-invitation');
    expect(request.request.body).toEqual({ token: 'tok2' });
    request.flush({});
  });

  it('accepts the invitation with a valid new password', async () => {
    const fixture = await open('tok3', { body: { email: 'ana@x.test', name: 'Ana', companyName: 'Rodalaser', needsPassword: true } });
    const input = (fixture.nativeElement as HTMLElement).querySelector('#password') as HTMLInputElement;
    input.value = 'ClaveSegura123';
    input.dispatchEvent(new Event('input'));
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="invitation-accept"]')?.click();
    const request = http().expectOne('/api/v1/auth/accept-invitation');
    expect(request.request.body).toEqual({ token: 'tok3', password: 'ClaveSegura123' });
    request.flush({});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Tu cuenta quedó activa');
  });

  it('refuses a short password without asking the server', async () => {
    const fixture = await open('tok4', { body: { email: 'ana@x.test', name: 'Ana', companyName: 'Rodalaser', needsPassword: true } });
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="invitation-accept"]')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('al menos 10 caracteres');
    http().expectNone('/api/v1/auth/accept-invitation');
  });

  it('says so when the link expired or was already used', async () => {
    const fixture = await open('old', { body: { code: 'INVITATION_INVALID', message: 'x' }, status: 404 });
    expect(text(fixture.nativeElement)).toContain('La invitación venció o ya fue usada.');
  });
});
