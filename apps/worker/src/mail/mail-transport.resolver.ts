import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MailSettings } from '@prisma/client';
import { isInternalAddress, mailSender } from '@rodasoft/domain';
import { lookup } from 'node:dns/promises';
import { createTransport, type Transporter } from 'nodemailer';
import { openSealed } from '../common/sealed';
import { PrismaService } from '../common/prisma.service';
import type { WorkerEnv } from '../config/env';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  attachments?: MailAttachment[];
}

/** How one e-mail leaves for one company: the sender it uses and the way it is delivered. */
export interface MailChannel {
  /** The company that owns the configuration, or `null` when the system variables send the e-mail. */
  companyId: string | null;
  send(message: MailMessage): Promise<void>;
}

const RESEND_URL = 'https://api.resend.com/emails';
/** Error code the ERP translates: the configured server resolves to a private or local address. */
export const MAIL_HOST_NOT_ALLOWED = 'MAIL_HOST_NOT_ALLOWED';
const HTTP_TIMEOUT_MS = 15_000;
const SMTP_TIMEOUT_MS = 10_000;

/** The parts of a configuration that decide how it sends: when none of them changes, the transport already built is kept. */
const fingerprint = (row: MailSettings): string =>
  JSON.stringify([row.provider, row.fromName, row.fromEmail, row.replyTo, row.smtpHost, row.smtpPort, row.smtpSecure, row.smtpUser, row.smtpPasswordEncrypted, row.apiKeyEncrypted]);

/**
 * Chooses how an e-mail is sent (HU-CFG-05). A company with its own enabled configuration sends through its SMTP or the Resend HTTP API;
 * every other e-mail (no configuration, switched off, or no company at all, like a password reset) uses the system variables
 * `SMTP_URL` and `MAIL_FROM`. The channel of a company is kept until its configuration changes.
 */
@Injectable()
export class MailTransportResolver {
  private readonly system: MailChannel;
  private readonly cache = new Map<string, { key: string; channel: MailChannel }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<WorkerEnv, true>,
  ) {
    const transport = createTransport(this.config.get('SMTP_URL'));
    this.system = { companyId: null, send: (message) => deliverBySmtp(transport, this.config.get('MAIL_FROM'), undefined, message) };
  }

  async resolve(companyId: string | null): Promise<MailChannel> {
    if (!companyId) return this.system;
    const row = await this.prisma.mailSettings.findUnique({ where: { companyId } });
    if (!row?.enabled) {
      this.cache.delete(companyId);
      return this.system;
    }
    // outside development the server must not resolve to the internal network; the address checked is the one used (no second lookup)
    const pinned = row.provider === 'SMTP' ? await this.publicAddress(row.smtpHost) : null;
    const key = fingerprint(row) + (pinned ?? '');
    const cached = this.cache.get(companyId);
    if (cached?.key === key) return cached.channel;
    const channel = this.build(row, pinned);
    this.cache.set(companyId, { key, channel });
    return channel;
  }

  /** The channel of the company's own configuration, or `null` when it has none switched on (the test e-mail needs it). */
  async resolveOwn(companyId: string): Promise<MailChannel | null> {
    const channel = await this.resolve(companyId);
    return channel.companyId ? channel : null;
  }

  /** The address to connect to (`null` in development, where the host is used as typed). Refuses a host that resolves to a private address. */
  private async publicAddress(host: string | null): Promise<string | null> {
    if (['development', 'test'].includes(this.config.get('NODE_ENV') ?? 'development')) return null;
    const addresses = host ? await lookup(host.trim(), { all: true }) : [];
    if (addresses.length === 0 || addresses.some((a) => isInternalAddress(a.address))) throw new Error(MAIL_HOST_NOT_ALLOWED);
    return addresses[0].address;
  }

  private build(row: MailSettings, pinned: string | null): MailChannel {
    const from = mailSender(row.fromName, row.fromEmail);
    const replyTo = row.replyTo ?? undefined;
    const secret = (sealed: string | null) => (sealed ? openSealed(sealed, this.config.get('SECRETS_KEY')) : undefined);
    if (row.provider === 'RESEND') {
      const apiKey = secret(row.apiKeyEncrypted);
      return { companyId: row.companyId, send: (message) => deliverByResend(apiKey ?? '', from, replyTo, message) };
    }
    const user = row.smtpUser ?? undefined;
    const transport = createTransport({
      host: pinned ?? row.smtpHost ?? undefined,
      ...(pinned ? { tls: { servername: row.smtpHost ?? undefined } } : {}),
      port: row.smtpPort ?? undefined,
      secure: row.smtpSecure,
      ...(user ? { auth: { user, pass: secret(row.smtpPasswordEncrypted) ?? '' } } : {}),
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: 2 * SMTP_TIMEOUT_MS,
    });
    return { companyId: row.companyId, send: (message) => deliverBySmtp(transport, from, replyTo, message) };
  }
}

async function deliverBySmtp(transport: Transporter, from: string, replyTo: string | undefined, message: MailMessage): Promise<void> {
  await transport.sendMail({ from, ...(replyTo ? { replyTo } : {}), to: message.to, subject: message.subject, html: message.html, ...(message.attachments ? { attachments: message.attachments } : {}) });
}

/** Resend's HTTP API (`POST /emails`). A non-2xx answer throws with the message Resend gives. */
async function deliverByResend(apiKey: string, from: string, replyTo: string | undefined, message: MailMessage): Promise<void> {
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(message.attachments ? { attachments: message.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}),
    }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  throw new Error(`Resend ${response.status}: ${body?.message ?? response.statusText}`);
}
