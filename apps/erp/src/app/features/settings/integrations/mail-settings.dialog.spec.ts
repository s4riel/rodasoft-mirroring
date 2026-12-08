import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MailSettingsView } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { MailSettingsDialog } from './mail-settings.dialog';

const BASE: MailSettingsView = {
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

@Component({ imports: [MailSettingsDialog], template: `<rs-mail-settings-dialog [(open)]="open" [mail]="mail()" (changed)="changed = $event" />` })
class Host {
  open = signal(true);
  mail = signal<MailSettingsView>(BASE);
  changed: MailSettingsView | null = null;
}

describe('MailSettingsDialog (HU-CFG-05)', () => {
  function create(mail: MailSettingsView = BASE) {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.mail.set(mail);
    fixture.detectChanges();
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const field = (fixture: { nativeElement: unknown }, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
  const fill = (fixture: ReturnType<typeof create>, id: string, value: string) => {
    const input = field(fixture, id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const save = (fixture: ReturnType<typeof create>) => {
    field(fixture, 'mail-settings-save').click();
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('does not call the API and shows what is missing when the form is incomplete', () => {
    const fixture = create();
    save(fixture);
    const content = text(el(fixture));
    expect(content).toContain('Escribe el nombre del remitente.');
    expect(content).toContain('Escribe el correo del remitente.');
    expect(content).toContain('Escribe el servidor SMTP.');
  });

  it('saves an SMTP configuration with the secret it was typed, and tells the page', () => {
    const fixture = create();
    fill(fixture, 'mail-from-name', 'Rodalaser');
    fill(fixture, 'mail-from-email', 'ventas@rodalaser.test');
    fill(fixture, 'mail-smtp-host', 'smtp.test');
    fill(fixture, 'mail-smtp-user', 'user');
    fill(fixture, 'mail-smtp-password', 's3cret');
    save(fixture);
    const request = httpOf().expectOne('/api/v1/settings/integrations/mail');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toMatchObject({ provider: 'SMTP', fromName: 'Rodalaser', fromEmail: 'ventas@rodalaser.test', smtpHost: 'smtp.test', smtpPort: 587, smtpUser: 'user', smtpPassword: 's3cret' });
    request.flush({ ...BASE, enabled: true, provider: 'SMTP', passwordPresent: true });
    fixture.detectChanges();
    expect(fixture.componentInstance.changed?.passwordPresent).toBe(true);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('shows a stored password as "Guardada" without its value, and sends it empty so the server keeps it', () => {
    const fixture = create({ ...BASE, enabled: true, provider: 'SMTP', fromName: 'Rodalaser', fromEmail: 'ventas@rodalaser.test', smtpHost: 'smtp.test', smtpPort: 587, smtpUser: 'user', passwordPresent: true });
    expect(text(el(fixture))).toContain('Guardada · dejar vacío para conservar');
    expect(field(fixture, 'mail-smtp-password').value).toBe('');
    save(fixture);
    const request = httpOf().expectOne('/api/v1/settings/integrations/mail');
    expect(request.request.body.smtpPassword).toBeNull();
    request.flush({ ...BASE, enabled: true, provider: 'SMTP' });
  });

  it('switches to Resend, which asks for the API key', () => {
    const fixture = create();
    (el(fixture).querySelector('[data-testid="mail-provider-resend"]') as HTMLElement).click();
    fixture.detectChanges();
    expect(field(fixture, 'mail-api-key')).not.toBeNull();
    expect(field(fixture, 'mail-smtp-host')).toBeNull();
    fill(fixture, 'mail-from-name', 'Rodalaser');
    fill(fixture, 'mail-from-email', 'ventas@rodalaser.test');
    save(fixture);
    expect(text(el(fixture))).toContain('Pega la clave de la API de Resend.');
    fill(fixture, 'mail-api-key', 're_abc');
    save(fixture);
    const request = httpOf().expectOne('/api/v1/settings/integrations/mail');
    expect(request.request.body).toMatchObject({ provider: 'RESEND', apiKey: 're_abc' });
    request.flush({ ...BASE, enabled: true, provider: 'RESEND', apiKeyPresent: true });
  });

  it('shows the error of the server in the dialog', () => {
    const fixture = create();
    fill(fixture, 'mail-from-name', 'Rodalaser');
    fill(fixture, 'mail-from-email', 'ventas@rodalaser.test');
    fill(fixture, 'mail-smtp-host', 'smtp.test');
    save(fixture);
    httpOf().expectOne('/api/v1/settings/integrations/mail').flush({ code: 'MAIL_CONFIG_INVALID', message: 'bad' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Revisa los datos del correo');
    expect(fixture.componentInstance.open()).toBe(true);
  });

  it('goes back to the system configuration from "Usar la configuración del sistema"', () => {
    const fixture = create({ ...BASE, enabled: true, provider: 'SMTP', fromName: 'R', fromEmail: 'a@b.co', smtpHost: 'h', smtpPort: 25 });
    field(fixture, 'mail-use-system').click();
    const request = httpOf().expectOne('/api/v1/settings/integrations/mail/disable');
    expect(request.request.method).toBe('POST');
    request.flush({ ...BASE, provider: 'SMTP' });
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('does not offer to go back to the system configuration when the company has none', () => {
    expect(field(create(), 'mail-use-system')).toBeNull();
  });
});
