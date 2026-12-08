import { mailSender, validateMailSettings } from './mail-settings';
import type { SaveMailSettings } from './settings-contracts';

const smtp: SaveMailSettings = { provider: 'SMTP', fromName: 'Rodalaser', fromEmail: 'ventas@rodalaser.test', smtpHost: 'smtp.test', smtpPort: 587 };
const fields = (input: SaveMailSettings, stored = {}) => validateMailSettings(input, stored).map((i) => `${i.field}:${i.rule}`);

describe('validateMailSettings', () => {
  it('accepts a complete SMTP and a complete Resend configuration', () => {
    expect(fields(smtp)).toEqual([]);
    expect(fields({ provider: 'RESEND', fromName: 'R', fromEmail: 'a@b.co', apiKey: 're_123' })).toEqual([]);
  });

  it('asks for the sender and checks its address', () => {
    expect(fields({ ...smtp, fromName: ' ', fromEmail: '' })).toEqual(['fromName:REQUIRED', 'fromEmail:REQUIRED']);
    expect(fields({ ...smtp, fromEmail: 'no-at', replyTo: 'bad' })).toEqual(['fromEmail:INVALID', 'replyTo:INVALID']);
  });

  it('asks for the host and a port from 1 to 65535 on SMTP', () => {
    expect(fields({ ...smtp, smtpHost: '', smtpPort: null })).toEqual(['smtpHost:REQUIRED', 'smtpPort:REQUIRED']);
    expect(fields({ ...smtp, smtpPort: 0 })).toEqual(['smtpPort:INVALID']);
    expect(fields({ ...smtp, smtpPort: 70_000 })).toEqual(['smtpPort:INVALID']);
    expect(fields({ ...smtp, smtpPort: 25.5 })).toEqual(['smtpPort:INVALID']);
  });

  it('keeps the stored secret when the field is empty, and asks for it only when none is stored', () => {
    expect(fields({ ...smtp, smtpUser: 'u' })).toEqual(['smtpPassword:REQUIRED']);
    expect(fields({ ...smtp, smtpUser: 'u' }, { passwordPresent: true })).toEqual([]);
    expect(fields({ ...smtp, smtpPassword: 'p' })).toEqual(['smtpUser:REQUIRED']);
    const resend: SaveMailSettings = { provider: 'RESEND', fromName: 'R', fromEmail: 'a@b.co' };
    expect(fields(resend)).toEqual(['apiKey:REQUIRED']);
    expect(fields(resend, { apiKeyPresent: true })).toEqual([]);
  });

  it('refuses an address with characters that break a header', () => {
    expect(fields({ ...smtp, fromEmail: 'a@b.co, c@d.co' })).toEqual(['fromEmail:INVALID']);
    expect(fields({ ...smtp, fromEmail: '<a@b.co>' })).toEqual(['fromEmail:INVALID']);
  });

  it('refuses a provider that does not exist', () => {
    expect(fields({ ...smtp, provider: 'FAX' as never })).toEqual(['provider:INVALID']);
  });
});

describe('mailSender', () => {
  it('builds "Name <address>" without characters that break the header', () => {
    expect(mailSender('Roda "Laser" <x>', ' a@b.co ')).toBe('Roda Laser x <a@b.co>');
  });
});
