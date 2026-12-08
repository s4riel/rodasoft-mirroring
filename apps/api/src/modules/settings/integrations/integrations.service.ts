import { Injectable } from '@nestjs/common';
import type { MailSettings } from '@prisma/client';
import { MAIL_TEST_PENDING_SECONDS, validateMailSettings, type IntegrationsSummary, type MailSettingsView, type MailTestResult, type SaveMailSettings } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SecretsService } from '../../../common/security/secrets.service';
import { FiscalSettingsService } from '../../invoicing/fiscal-settings.service';
import { settingsErrors } from '../settings.errors';
import { isMailHostAllowed } from './mail-host-guard';
import type { Prisma } from '@prisma/client';

/** A test the worker never answered stops counting as pending after this long, and is shown as failed. */
const TEST_GIVE_UP_MS = 2 * 60_000;

const EMPTY_VIEW: MailSettingsView = {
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

/** A secret the form sent: a blank one means "keep what is stored". */
const typed = (value: string | null | undefined): string | null => (value && value.trim() ? value : null);

/**
 * Settings › Integraciones (HU-CFG-05). The e-mail of a company goes out by its own SMTP or by the Resend HTTP API; its secrets are
 * stored encrypted and never leave this service (the view only says whether one is stored). Without a saved configuration, or with it
 * switched off, the worker falls back to the system variables. WhatsApp and the payment gateway wait for the client to choose a provider.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly secrets: SecretsService,
    private readonly fiscal: FiscalSettingsService,
  ) {}

  private get companyId(): string {
    return this.cls.get('companyId') ?? '';
  }

  async summary(): Promise<IntegrationsSummary> {
    const [siat, row] = await Promise.all([this.fiscal.summary(), this.prisma.tenant.mailSettings.findUnique({ where: { companyId: this.companyId } })]);
    return {
      siat: {
        environment: siat.environment,
        connection: siat.connection,
        signature: { present: siat.signature.present, expiresAt: siat.signature.expiresAt, health: siat.signature.health },
        credentials: { tokenPresent: siat.credentials.tokenPresent, tokenExpiresAt: siat.credentials.tokenExpiresAt, tokenHealth: siat.credentials.tokenHealth },
      },
      mail: this.present(row),
      whatsapp: { status: 'PENDING_PROVIDER' },
      paymentGateway: { status: 'PENDING_PROVIDER' },
    };
  }

  async saveMail(input: SaveMailSettings): Promise<MailSettingsView> {
    const current = await this.prisma.tenant.mailSettings.findUnique({ where: { companyId: this.companyId } });
    // a stored secret is only kept while it still goes to the same place: pointing the host, port or user somewhere else asks for it again,
    // so nobody can make the worker authenticate against a server of their own with the saved password
    const sameEndpoint = !!current && current.provider === input.provider && (input.provider === 'RESEND' || (current.smtpHost === (input.smtpHost?.trim() ?? null) && current.smtpPort === (input.smtpPort ?? null) && current.smtpUser === (typed(input.smtpUser)?.trim() ?? null)));
    const keptPassword = sameEndpoint ? (current?.smtpPasswordEncrypted ?? null) : null;
    const keptApiKey = sameEndpoint ? (current?.apiKeyEncrypted ?? null) : null;
    const issues = validateMailSettings(input, { passwordPresent: !!keptPassword, apiKeyPresent: !!keptApiKey });
    if (issues.length > 0) throw settingsErrors.mailConfigInvalid(issues);
    if (input.provider === 'SMTP' && !(await isMailHostAllowed(input.smtpHost ?? ''))) throw settingsErrors.mailHostNotAllowed();

    const smtp = input.provider === 'SMTP';
    const smtpUser = smtp ? typed(input.smtpUser)?.trim() ?? null : null;
    const newPassword = smtp && smtpUser ? typed(input.smtpPassword) : null;
    const newApiKey = !smtp ? typed(input.apiKey) : null;
    const data: Prisma.MailSettingsUncheckedUpdateInput = {
      enabled: true,
      provider: input.provider,
      fromName: input.fromName.trim(),
      fromEmail: input.fromEmail.trim(),
      replyTo: typed(input.replyTo)?.trim() ?? null,
      smtpHost: smtp ? (input.smtpHost?.trim() ?? null) : null,
      smtpPort: smtp ? (input.smtpPort ?? null) : null,
      smtpSecure: smtp ? (input.smtpSecure ?? false) : false,
      smtpUser,
      // the password of the other provider (or of a user that was removed) goes away; otherwise a blank keeps the stored one
      smtpPasswordEncrypted: !smtp || !smtpUser ? null : newPassword ? this.secrets.encrypt(newPassword) : keptPassword,
      apiKeyEncrypted: smtp ? null : newApiKey ? this.secrets.encrypt(newApiKey) : keptApiKey,
      // the configuration changed: the old test says nothing about it
      lastTestAt: null,
      lastTestStatus: null,
      lastTestError: null,
      lastTestTo: null,
      updatedById: this.cls.get('userId'),
    };
    const row = await this.prisma.tenant.$transaction(async (tx) => {
      const saved = await tx.mailSettings.upsert({ where: { companyId: this.companyId }, update: data, create: data as Prisma.MailSettingsUncheckedCreateInput });
      await this.audit.log(
        {
          action: 'settings.mail.update',
          entity: 'MailSettings',
          entityId: this.companyId,
          before: current ? this.audited(current) : null,
          after: { ...this.audited(saved), passwordChanged: !!newPassword, apiKeyChanged: !!newApiKey },
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return saved;
    });
    return this.present(row);
  }

  /** Back to the system variables: the saved configuration stays, switched off. */
  async disableMail(): Promise<MailSettingsView> {
    const current = await this.prisma.tenant.mailSettings.findUnique({ where: { companyId: this.companyId } });
    if (!current || !current.enabled) return this.present(current);
    const row = await this.prisma.tenant.$transaction(async (tx) => {
      const saved = await tx.mailSettings.update({ where: { companyId: this.companyId }, data: { enabled: false, updatedById: this.cls.get('userId') } });
      await this.audit.log({ action: 'settings.mail.disable', entity: 'MailSettings', entityId: this.companyId, before: this.audited(current), after: this.audited(saved) }, tx as unknown as Prisma.TransactionClient);
      return saved;
    });
    return this.present(row);
  }

  /** Queues a test e-mail; the worker writes the result into `lastTest*`. One test at a time: a second one inside a minute is refused. */
  async requestTest(to: string): Promise<MailTestResult> {
    const now = new Date();
    return this.prisma.tenant.$transaction(async (tx: TenantTransaction) => {
      const current = await tx.mailSettings.findUnique({ where: { companyId: this.companyId } });
      if (!current || !current.enabled) throw settingsErrors.mailNotConfigured();
      // atomic: two clicks at once cannot both pass
      const cutoff = new Date(now.getTime() - MAIL_TEST_PENDING_SECONDS * 1000);
      const claimed = await tx.mailSettings.updateMany({
        where: { companyId: this.companyId, OR: [{ lastTestAt: null }, { lastTestStatus: { not: null } }, { lastTestAt: { lt: cutoff } }] },
        data: { lastTestAt: now, lastTestStatus: null, lastTestError: null, lastTestTo: to },
      });
      if (claimed.count === 0) throw settingsErrors.mailTestPending();
      await this.outbox.publish('settings.mail-test', { to, requestedAt: now.toISOString() }, { tx, companyId: this.companyId });
      await this.audit.log({ action: 'settings.mail.test', entity: 'MailSettings', entityId: this.companyId, after: { to } }, tx as unknown as Prisma.TransactionClient);
      return { status: 'PENDING' as const, to, requestedAt: now.toISOString() };
    });
  }

  /** What the audit log keeps: the settings without any secret. */
  private audited(row: MailSettings) {
    return {
      enabled: row.enabled,
      provider: row.provider,
      fromName: row.fromName,
      fromEmail: row.fromEmail,
      replyTo: row.replyTo,
      smtpHost: row.smtpHost,
      smtpPort: row.smtpPort,
      smtpSecure: row.smtpSecure,
      smtpUser: row.smtpUser,
      passwordPresent: !!row.smtpPasswordEncrypted,
      apiKeyPresent: !!row.apiKeyEncrypted,
    };
  }

  private present(row: MailSettings | null, now = new Date()): MailSettingsView {
    if (!row) return EMPTY_VIEW;
    let lastTest: MailSettingsView['lastTest'] = null;
    if (row.lastTestAt) {
      const pending = row.lastTestStatus === null;
      const gaveUp = pending && now.getTime() - row.lastTestAt.getTime() > TEST_GIVE_UP_MS;
      lastTest = {
        status: gaveUp ? 'FAILED' : (row.lastTestStatus ?? 'PENDING'),
        at: row.lastTestAt.toISOString(),
        to: row.lastTestTo,
        error: gaveUp ? 'NO_RESPONSE' : row.lastTestError,
      };
    }
    return {
      enabled: row.enabled,
      provider: row.provider,
      fromName: row.fromName,
      fromEmail: row.fromEmail,
      replyTo: row.replyTo,
      smtpHost: row.smtpHost,
      smtpPort: row.smtpPort,
      smtpSecure: row.smtpSecure,
      smtpUser: row.smtpUser,
      passwordPresent: !!row.smtpPasswordEncrypted,
      apiKeyPresent: !!row.apiKeyEncrypted,
      lastTest,
      lastDelivery: row.lastDeliveryAt && row.lastDeliveryStatus ? { status: row.lastDeliveryStatus, at: row.lastDeliveryAt.toISOString(), error: row.lastDeliveryError } : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
