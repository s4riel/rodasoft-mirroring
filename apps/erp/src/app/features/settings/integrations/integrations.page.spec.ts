import { TestBed } from '@angular/core/testing';
import type { IntegrationsSummary, MailSettingsView } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { IntegrationsPage } from './integrations.page';

const NO_MAIL: MailSettingsView = {
  enabled: false,
  provider: null,
  fromName: null,
  fromEmail: null,
  replyTo: null,
  smtpHost: null,
  smtpPort: null,
  smtpSecure: false,
  smtpUser: null,
  passwordPresent: false,
  apiKeyPresent: false,
  lastTest: null,
  lastDelivery: null,
  updatedAt: null,
};

const summary = (mail: Partial<MailSettingsView> = {}, siat: Partial<IntegrationsSummary['siat']> = {}): IntegrationsSummary => ({
  siat: {
    environment: 'PRODUCTION',
    connection: { status: 'ONLINE', checkedAt: '2026-12-07T14:00:00.000Z' },
    signature: { present: true, expiresAt: '2027-03-01T12:00:00.000Z', health: 'OK' },
    credentials: { tokenPresent: true, tokenExpiresAt: '2027-03-01T12:00:00.000Z', tokenHealth: 'OK' },
    ...siat,
  },
  mail: { ...NO_MAIL, ...mail },
  whatsapp: { status: 'PENDING_PROVIDER' },
  paymentGateway: { status: 'PENDING_PROVIDER' },
});

describe('IntegrationsPage (HU-CFG-05)', () => {
  async function open(data: IntegrationsSummary, granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(IntegrationsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/integrations').flush(data);
    fixture.detectChanges();
    return fixture;
  }
  const card = (fixture: Awaited<ReturnType<typeof open>>, id: string) => (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="integration-${id}"]`) as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the SIAT card with its environment, signature expiry, connection and the link to the fiscal settings', async () => {
    const fixture = await open(summary());
    const siat = text(card(fixture, 'siat'));
    expect(siat).toContain('Producción');
    expect(siat).toContain('Vigente hasta el 01/03/2027');
    expect(siat).toContain('En línea');
    expect(card(fixture, 'siat').querySelector('[data-testid="integration-siat-link"]')?.getAttribute('href')).toBe('/invoicing/settings');
  });

  it('flags the SIAT card when the signature is missing or expired', async () => {
    const fixture = await open(summary({}, { signature: { present: false, expiresAt: null, health: 'OK' } }));
    expect(text(card(fixture, 'siat'))).toContain('Sin firma digital');
    expect(text(card(fixture, 'siat'))).toContain('Pendiente');
  });

  it('shows WhatsApp and the payment gateway as read-only "Pendiente de proveedor" cards, without any credential field', async () => {
    const fixture = await open(summary());
    for (const id of ['whatsapp', 'gateway']) {
      expect(text(card(fixture, id))).toContain('Pendiente de proveedor');
      expect(card(fixture, id).querySelectorAll('input, button')).toHaveLength(0);
    }
    expect(text(card(fixture, 'gateway'))).toContain('se confirman a mano en caja');
  });

  it('says the system configuration sends the e-mails when the company has none, and disables the test button', async () => {
    const fixture = await open(summary());
    const mail = card(fixture, 'mail');
    expect(text(mail)).toContain('Configuración del sistema');
    expect(text(mail)).toContain('Sin pruebas');
    expect((mail.querySelector('[data-testid="integration-mail-test-open"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the own provider, the sender and the last test and delivery, never a secret', async () => {
    const fixture = await open(
      summary({
        enabled: true,
        provider: 'SMTP',
        fromName: 'Rodalaser',
        fromEmail: 'ventas@rodalaser.test',
        smtpHost: 'smtp.test',
        smtpPort: 587,
        passwordPresent: true,
        lastTest: { status: 'OK', at: '2026-12-07T14:00:00.000Z', to: 'ana@demo.test', error: null },
        lastDelivery: { status: 'FAILED', at: '2026-12-07T15:00:00.000Z', error: 'connect ECONNREFUSED' },
      }),
    );
    const mail = text(card(fixture, 'mail'));
    expect(mail).toContain('Servidor SMTP');
    expect(mail).toContain('Rodalaser <ventas@rodalaser.test>');
    expect(mail).toContain('Correcto');
    expect(mail).toContain('connect ECONNREFUSED');
    expect(mail).toContain('Requiere atención');
    expect((card(fixture, 'mail').querySelector('[data-testid="integration-mail-test-open"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not show the old test or delivery of a configuration that was switched off (they belong to the own configuration)', async () => {
    const fixture = await open(
      summary({
        enabled: false,
        provider: 'SMTP',
        lastTest: { status: 'FAILED', at: '2026-12-07T14:00:00.000Z', to: 'ana@demo.test', error: 'connect ECONNREFUSED ::1:1999' },
        lastDelivery: { status: 'FAILED', at: '2026-12-07T15:00:00.000Z', error: 'connect ECONNREFUSED' },
      }),
    );
    const mail = text(card(fixture, 'mail'));
    expect(mail).toContain('Configuración del sistema');
    expect(mail).toContain('Sin pruebas');
    expect(mail).toContain('Sin envíos con esta configuración');
    expect(mail).not.toContain('ECONNREFUSED');
  });

  it('opens the configuration dialog from "Configurar"', async () => {
    const fixture = await open(summary());
    (card(fixture, 'mail').querySelector('[data-testid="integration-mail-configure"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="mail-settings-save"]')).not.toBeNull();
  });

  it('hides the mail actions from who cannot manage integrations', async () => {
    const fixture = await open(summary(), ['settings.company.view']);
    expect(card(fixture, 'mail').querySelector('[data-testid="integration-mail-configure"]')).toBeNull();
    expect(card(fixture, 'mail').querySelector('[data-testid="integration-mail-test-open"]')).toBeNull();
  });

  it('shows the no-permission state when the API answers 403, and the error state with a retry otherwise', async () => {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(IntegrationsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/integrations').flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso para ver las integraciones');
  });

  it('shows the error state with a retry that loads again', async () => {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(IntegrationsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/integrations').flush({ code: 'X', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No pudimos cargar las integraciones');
    ((fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/integrations').flush(summary());
    fixture.detectChanges();
    expect(card(fixture, 'siat')).not.toBeNull();
  });
});
