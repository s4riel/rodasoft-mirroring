/** Integration test of Settings › Integraciones (HU-CFG-05) against the real Postgres: the e-mail configuration, its secrets and the test e-mail. */
import { codeOf, createSettingsFixture } from '../settings.int-fixture';
import type { SaveMailSettings } from '@rodasoft/domain';

const fx = createSettingsFixture('cfg5');
const { state } = fx;
const as = () => fx.settings(state.admin);

const smtp: SaveMailSettings = { provider: 'SMTP', fromName: 'Rodalaser', fromEmail: 'ventas@rodalaser.test', smtpHost: 'smtp.test', smtpPort: 587, smtpSecure: true, smtpUser: 'user', smtpPassword: 'p4ss-secret' };
const resend: SaveMailSettings = { provider: 'RESEND', fromName: 'Rodalaser', fromEmail: 'ventas@rodalaser.test', apiKey: 're_secret_key' };

describe('Integrations (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean(), 30_000);

  it('without a saved configuration the summary says the system variables send the e-mails, and WhatsApp and the gateway wait for a provider', async () => {
    const summary = await as().integrations.summary();
    expect(summary.mail).toMatchObject({ enabled: false, provider: null, lastTest: null, lastDelivery: null });
    expect(summary.whatsapp).toEqual({ status: 'PENDING_PROVIDER' });
    expect(summary.paymentGateway).toEqual({ status: 'PENDING_PROVIDER' });
    expect(summary.siat).toMatchObject({ environment: 'TEST', signature: { present: false }, credentials: { tokenPresent: false } });
  });

  it('saves the SMTP configuration encrypted and never returns a secret', async () => {
    const view = await as().integrations.saveMail(smtp);
    expect(view).toMatchObject({ enabled: true, provider: 'SMTP', smtpHost: 'smtp.test', smtpPort: 587, smtpSecure: true, smtpUser: 'user', passwordPresent: true, apiKeyPresent: false });
    expect(JSON.stringify(view)).not.toContain('p4ss-secret');
    expect(JSON.stringify(await as().integrations.summary())).not.toContain('p4ss-secret');

    const row = await state.base.mailSettings.findUniqueOrThrow({ where: { companyId: state.companyId } });
    expect(row.smtpPasswordEncrypted).toMatch(/^v1\./);
    expect(row.smtpPasswordEncrypted).not.toContain('p4ss-secret');
    const sealed = fx.secrets.decrypt(row.smtpPasswordEncrypted as string).toString('utf8');
    expect(sealed).toBe('p4ss-secret');
  });

  it('outside development refuses an SMTP host that is an internal address, and keeps nothing', async () => {
    const original = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';
    try {
      for (const host of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1']) {
        expect(await codeOf(as().integrations.saveMail({ ...smtp, smtpHost: host }))).toBe('MAIL_HOST_NOT_ALLOWED');
      }
      expect(await state.base.mailSettings.findUnique({ where: { companyId: state.companyId } })).toBeNull();
      // a public address and the Resend provider (a fixed HTTPS endpoint) are not affected
      await expect(as().integrations.saveMail({ ...smtp, smtpHost: '8.8.8.8' })).resolves.toMatchObject({ smtpHost: '8.8.8.8' });
      await expect(as().integrations.saveMail(resend)).resolves.toMatchObject({ provider: 'RESEND' });
    } finally {
      process.env['NODE_ENV'] = original;
    }
  });

  it('an empty secret keeps the stored one, a new one replaces it', async () => {
    await as().integrations.saveMail(smtp);
    const first = (await state.base.mailSettings.findUniqueOrThrow({ where: { companyId: state.companyId } })).smtpPasswordEncrypted;
    await as().integrations.saveMail({ ...smtp, smtpPassword: '', fromName: 'Rodalaser Norte' });
    const kept = await state.base.mailSettings.findUniqueOrThrow({ where: { companyId: state.companyId } });
    expect(kept.smtpPasswordEncrypted).toBe(first);
    expect(kept.fromName).toBe('Rodalaser Norte');
    await as().integrations.saveMail({ ...smtp, smtpPassword: 'another' });
    const changed = await state.base.mailSettings.findUniqueOrThrow({ where: { companyId: state.companyId } });
    expect(fx.secrets.decrypt(changed.smtpPasswordEncrypted as string).toString('utf8')).toBe('another');
  });

  it('asks for the password again when the host, the port or the user change, so a saved password cannot be sent somewhere else', async () => {
    await as().integrations.saveMail(smtp);
    for (const change of [{ smtpHost: 'evil.test' }, { smtpPort: 25 }, { smtpUser: 'other' }]) {
      expect(await codeOf(as().integrations.saveMail({ ...smtp, ...change, smtpPassword: '' }))).toBe('MAIL_CONFIG_INVALID');
    }
    // typing the password with the change is fine, and so is changing only the sender
    await expect(as().integrations.saveMail({ ...smtp, smtpHost: 'new.test', smtpPassword: 'again' })).resolves.toMatchObject({ smtpHost: 'new.test', passwordPresent: true });
    await expect(as().integrations.saveMail({ ...smtp, smtpHost: 'new.test', smtpPassword: '', fromName: 'Otro' })).resolves.toMatchObject({ passwordPresent: true });
  });

  it('saves Resend with its API key, and switching to SMTP drops the key', async () => {
    const view = await as().integrations.saveMail(resend);
    expect(view).toMatchObject({ provider: 'RESEND', apiKeyPresent: true, passwordPresent: false, smtpHost: null });
    expect(JSON.stringify(view)).not.toContain('re_secret_key');
    const afterSmtp = await as().integrations.saveMail({ ...smtp, smtpUser: null, smtpPassword: null });
    expect(afterSmtp).toMatchObject({ provider: 'SMTP', apiKeyPresent: false, passwordPresent: false });
  });

  it('refuses an incomplete or invalid configuration with MAIL_CONFIG_INVALID', async () => {
    expect(await codeOf(as().integrations.saveMail({ ...smtp, fromEmail: 'nope' }))).toBe('MAIL_CONFIG_INVALID');
    expect(await codeOf(as().integrations.saveMail({ ...smtp, smtpPort: 70_000 }))).toBe('MAIL_CONFIG_INVALID');
    expect(await codeOf(as().integrations.saveMail({ provider: 'RESEND', fromName: 'R', fromEmail: 'a@b.co' }))).toBe('MAIL_CONFIG_INVALID');
    expect(await state.base.mailSettings.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('every change is audited without any secret value', async () => {
    await as().integrations.saveMail(smtp);
    await as().integrations.saveMail({ ...resend, replyTo: 'soporte@rodalaser.test' });
    await as().integrations.disableMail();
    const logs = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: { startsWith: 'settings.mail' } }, orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual(['settings.mail.update', 'settings.mail.update', 'settings.mail.disable']);
    const dump = JSON.stringify(logs.map((l) => [l.before, l.after]));
    for (const secret of ['p4ss-secret', 're_secret_key', 'v1.']) expect(dump).not.toContain(secret);
    expect(logs[1].after).toMatchObject({ provider: 'RESEND', apiKeyChanged: true });
  });

  it('disabling goes back to the system variables but keeps the saved configuration', async () => {
    await as().integrations.saveMail(smtp);
    const view = await as().integrations.disableMail();
    expect(view).toMatchObject({ enabled: false, provider: 'SMTP', passwordPresent: true });
    // re-saving switches it on again, with the stored password
    expect(await as().integrations.saveMail({ ...smtp, smtpPassword: null })).toMatchObject({ enabled: true, passwordPresent: true });
  });

  describe('test e-mail', () => {
    it('is refused without an enabled configuration', async () => {
      expect(await codeOf(as().integrations.requestTest('ana@example.com'))).toBe('MAIL_NOT_CONFIGURED');
      await as().integrations.saveMail(smtp);
      await as().integrations.disableMail();
      expect(await codeOf(as().integrations.requestTest('ana@example.com'))).toBe('MAIL_NOT_CONFIGURED');
    });

    it('queues settings.mail-test, marks the test as pending and refuses a second one while it runs', async () => {
      await as().integrations.saveMail(smtp);
      const result = await as().integrations.requestTest('ana@example.com');
      expect(result).toMatchObject({ status: 'PENDING', to: 'ana@example.com' });
      const events = await state.base.outboxEvent.findMany({ where: { companyId: state.companyId, type: 'settings.mail-test' } });
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({ to: 'ana@example.com' });
      expect((await as().integrations.summary()).mail.lastTest).toMatchObject({ status: 'PENDING', to: 'ana@example.com' });
      expect(await codeOf(as().integrations.requestTest('ana@example.com'))).toBe('MAIL_TEST_PENDING');
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'settings.mail-test' } })).toBe(1);
    });

    it('allows a new test once the worker answered, and shows its result', async () => {
      await as().integrations.saveMail(smtp);
      await as().integrations.requestTest('ana@example.com');
      await state.base.mailSettings.update({ where: { companyId: state.companyId }, data: { lastTestStatus: 'FAILED', lastTestError: 'connect ECONNREFUSED' } });
      expect((await as().integrations.summary()).mail.lastTest).toMatchObject({ status: 'FAILED', error: 'connect ECONNREFUSED' });
      await expect(as().integrations.requestTest('ana@example.com')).resolves.toMatchObject({ status: 'PENDING' });
    });

    it('lets a test that the worker never answered go after a minute', async () => {
      await as().integrations.saveMail(smtp);
      await as().integrations.requestTest('ana@example.com');
      await state.base.mailSettings.update({ where: { companyId: state.companyId }, data: { lastTestAt: new Date(Date.now() - 61_000) } });
      await expect(as().integrations.requestTest('ana@example.com')).resolves.toMatchObject({ status: 'PENDING' });
    });

    it('two clicks at once queue a single e-mail', async () => {
      await as().integrations.saveMail(smtp);
      const settled = await Promise.allSettled([as().integrations.requestTest('a@example.com'), as().integrations.requestTest('b@example.com')]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'settings.mail-test' } })).toBe(1);
    }, 30_000);

    it('saving a new configuration clears the old test', async () => {
      await as().integrations.saveMail(smtp);
      await as().integrations.requestTest('ana@example.com');
      await as().integrations.saveMail({ ...smtp, smtpHost: 'other.test' });
      expect((await as().integrations.summary()).mail.lastTest).toBeNull();
    });
  });

  describe('Resumen row', () => {
    const row = async () => (await as().overview.get()).items.find((i) => i.key === 'mail');

    it('is pending while only the system variables send the e-mails', async () => {
      expect(await row()).toMatchObject({ status: 'PENDING', link: '/settings/integrations' });
    });

    it('is complete once the last test went well, and needs attention when a test or a delivery failed', async () => {
      await as().integrations.saveMail(smtp);
      expect((await row())?.status).toBe('PENDING');
      await state.base.mailSettings.update({ where: { companyId: state.companyId }, data: { lastTestAt: new Date(), lastTestStatus: 'OK' } });
      expect((await row())?.status).toBe('COMPLETE');
      await state.base.mailSettings.update({ where: { companyId: state.companyId }, data: { lastDeliveryAt: new Date(), lastDeliveryStatus: 'FAILED', lastDeliveryError: 'x' } });
      expect((await row())?.status).toBe('ATTENTION');
      await state.base.mailSettings.update({ where: { companyId: state.companyId }, data: { lastDeliveryStatus: 'OK', lastTestStatus: 'FAILED' } });
      expect((await row())?.status).toBe('ATTENTION');
    });
  });

  it('keeps each company to its own configuration', async () => {
    await as().integrations.saveMail(smtp);
    fx.useCompany(state.otherCompanyId);
    const other = fx.settings(state.admin);
    expect((await other.integrations.summary()).mail).toMatchObject({ enabled: false, provider: null });
    expect(await codeOf(other.integrations.requestTest('ana@example.com'))).toBe('MAIL_NOT_CONFIGURED');
    await other.integrations.disableMail();
    fx.useCompany(state.companyId);
    expect((await as().integrations.summary()).mail).toMatchObject({ enabled: true, provider: 'SMTP' });
  });
});
