import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IntegrationsSummary, MailSettingsView } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { MailTestDialog } from './mail-test.dialog';

const MAIL: MailSettingsView = {
  enabled: true,
  provider: 'SMTP',
  fromName: 'R',
  fromEmail: 'a@b.co',
  replyTo: null,
  smtpHost: 'h',
  smtpPort: 25,
  smtpSecure: false,
  smtpUser: null,
  passwordPresent: false,
  apiKeyPresent: false,
  lastTest: null,
  lastDelivery: null,
  updatedAt: null,
};
const summary = (lastTest: MailSettingsView['lastTest']): IntegrationsSummary => ({
  siat: { environment: 'TEST', connection: { status: 'UNKNOWN', checkedAt: null }, signature: { present: false, expiresAt: null, health: 'OK' }, credentials: { tokenPresent: false, tokenExpiresAt: null, tokenHealth: 'OK' } },
  mail: { ...MAIL, lastTest },
  whatsapp: { status: 'PENDING_PROVIDER' },
  paymentGateway: { status: 'PENDING_PROVIDER' },
});

@Component({ imports: [MailTestDialog], template: `<rs-mail-test-dialog [(open)]="open" [mail]="mail" (finished)="finished = finished + 1" />` })
class Host {
  open = signal(true);
  mail = MAIL;
  finished = 0;
}

describe('MailTestDialog (HU-CFG-05)', () => {
  function create() {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const typeTo = (fixture: ReturnType<typeof create>, value: string) => {
    const input = el(fixture).querySelector('[data-testid="mail-test-to"]') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const send = (fixture: ReturnType<typeof create>) => {
    (el(fixture).querySelector('[data-testid="mail-test-send"]') as HTMLButtonElement).click();
    fixture.detectChanges();
  };
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    httpOf().verify();
  });

  it('asks for a valid address before sending', () => {
    const fixture = create();
    typeTo(fixture, 'not-an-email');
    send(fixture);
    expect(text(el(fixture))).toContain('Escribe un correo válido.');
  });

  it('queues the test, asks every 2 seconds and shows the success when the worker answers OK', () => {
    const fixture = create();
    typeTo(fixture, 'ana@demo.test');
    send(fixture);
    const queued = httpOf().expectOne('/api/v1/settings/integrations/mail/test');
    expect(queued.request.body).toEqual({ to: 'ana@demo.test' });
    queued.flush({ status: 'PENDING', to: 'ana@demo.test', requestedAt: '2026-12-07T14:00:00.000Z' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="mail-test-waiting"]')).not.toBeNull();

    jest.advanceTimersByTime(2000);
    httpOf().expectOne('/api/v1/settings/integrations').flush(summary({ status: 'PENDING', at: '2026-12-07T14:00:00.000Z', to: 'ana@demo.test', error: null }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="mail-test-waiting"]')).not.toBeNull();

    jest.advanceTimersByTime(2000);
    httpOf().expectOne('/api/v1/settings/integrations').flush(summary({ status: 'OK', at: '2026-12-07T14:00:00.000Z', to: 'ana@demo.test', error: null }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="mail-test-ok"]')).not.toBeNull();
    expect(fixture.componentInstance.finished).toBe(1);
    jest.advanceTimersByTime(10_000); // polling stopped: no more requests
  });

  it('shows the error the worker saved when the test fails', () => {
    const fixture = create();
    typeTo(fixture, 'ana@demo.test');
    send(fixture);
    httpOf().expectOne('/api/v1/settings/integrations/mail/test').flush({ status: 'PENDING', to: 'ana@demo.test', requestedAt: 'x' });
    jest.advanceTimersByTime(2000);
    httpOf().expectOne('/api/v1/settings/integrations').flush(summary({ status: 'FAILED', at: '2026-12-07T14:00:00.000Z', to: 'ana@demo.test', error: 'connect ECONNREFUSED 127.0.0.1:2525' }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="mail-test-failed"]'))).toContain('connect ECONNREFUSED 127.0.0.1:2525');
  });

  it('gives up after 30 seconds without an answer', () => {
    const fixture = create();
    typeTo(fixture, 'ana@demo.test');
    send(fixture);
    httpOf().expectOne('/api/v1/settings/integrations/mail/test').flush({ status: 'PENDING', to: 'ana@demo.test', requestedAt: 'x' });
    for (let elapsed = 0; elapsed < 30_000; elapsed += 2000) {
      jest.advanceTimersByTime(2000);
      httpOf().expectOne('/api/v1/settings/integrations').flush(summary({ status: 'PENDING', at: 'x', to: 'ana@demo.test', error: null }));
    }
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="mail-test-timeout"]')).not.toBeNull();
  });

  it('shows the server error when a test is already running', () => {
    const fixture = create();
    typeTo(fixture, 'ana@demo.test');
    send(fixture);
    httpOf().expectOne('/api/v1/settings/integrations/mail/test').flush({ code: 'MAIL_TEST_PENDING', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="mail-test-error"]'))).toContain('Ya se está enviando un correo de prueba');
  });
});
