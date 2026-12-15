import { expect } from '@playwright/test';

/** Mailpit of `pnpm dev:infra`: the worker sends every e-mail of the e2e stack there. */
export const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://localhost:8025';

export interface MailSummary {
  ID: string;
  Subject: string;
  From: { Address: string; Name: string };
  To: { Address: string; Name: string }[];
  Attachments: number;
}

/** The messages Mailpit holds for one recipient, newest first. */
export async function mailsTo(address: string): Promise<MailSummary[]> {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  if (!response.ok) throw new Error(`Mailpit answered ${response.status}`);
  return ((await response.json()) as { messages: MailSummary[] }).messages;
}

/** Waits until the worker delivered a message to the address (the outbox and the mail queue take a few seconds) and returns the newest. */
export async function waitForMail(address: string, timeout = 45_000): Promise<MailSummary> {
  await expect
    .poll(async () => (await mailsTo(address)).length, { timeout, message: `an e-mail to ${address}` })
    .toBeGreaterThan(0);
  return (await mailsTo(address))[0];
}
