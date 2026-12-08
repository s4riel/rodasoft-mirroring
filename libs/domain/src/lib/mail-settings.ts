import type { MailProvider, SaveMailSettings } from './settings-contracts';

/** A rule of the e-mail configuration that the input breaks, by field. */
export interface MailSettingsIssue {
  field: keyof SaveMailSettings;
  rule: 'REQUIRED' | 'INVALID';
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const MAIL_PROVIDERS: readonly MailProvider[] = ['SMTP', 'RESEND'];
export const MAIL_TEST_PENDING_SECONDS = 60;

const blank = (value: string | null | undefined): boolean => !value || !value.trim();

/**
 * Checks the e-mail configuration a company saves: the sender, the port and what each provider needs. `stored` says which secrets are
 * already saved: an empty secret keeps the stored one, so it only counts as missing when there is none.
 */
export function validateMailSettings(input: SaveMailSettings, stored: { passwordPresent?: boolean; apiKeyPresent?: boolean } = {}): MailSettingsIssue[] {
  const issues: MailSettingsIssue[] = [];
  if (!MAIL_PROVIDERS.includes(input.provider)) issues.push({ field: 'provider', rule: 'INVALID' });
  if (blank(input.fromName)) issues.push({ field: 'fromName', rule: 'REQUIRED' });
  if (blank(input.fromEmail)) issues.push({ field: 'fromEmail', rule: 'REQUIRED' });
  else if (!EMAIL.test(input.fromEmail.trim())) issues.push({ field: 'fromEmail', rule: 'INVALID' });
  if (!blank(input.replyTo) && !EMAIL.test((input.replyTo ?? '').trim())) issues.push({ field: 'replyTo', rule: 'INVALID' });

  if (input.provider === 'SMTP') {
    if (blank(input.smtpHost)) issues.push({ field: 'smtpHost', rule: 'REQUIRED' });
    if (input.smtpPort === null || input.smtpPort === undefined) issues.push({ field: 'smtpPort', rule: 'REQUIRED' });
    else if (!Number.isInteger(input.smtpPort) || input.smtpPort < 1 || input.smtpPort > 65_535) issues.push({ field: 'smtpPort', rule: 'INVALID' });
    // a password without a user makes no sense; a user without a password only holds when one is already stored
    if (!blank(input.smtpPassword) && blank(input.smtpUser)) issues.push({ field: 'smtpUser', rule: 'REQUIRED' });
    if (!blank(input.smtpUser) && blank(input.smtpPassword) && !stored.passwordPresent) issues.push({ field: 'smtpPassword', rule: 'REQUIRED' });
  } else if (input.provider === 'RESEND') {
    if (blank(input.apiKey) && !stored.apiKeyPresent) issues.push({ field: 'apiKey', rule: 'REQUIRED' });
  }
  return issues;
}

/** `Name <address>`, the way a mail transport takes a sender. */
export const mailSender = (name: string, address: string): string => `${name.replace(/["<>\r\n]/g, '').trim()} <${address.trim()}>`;
