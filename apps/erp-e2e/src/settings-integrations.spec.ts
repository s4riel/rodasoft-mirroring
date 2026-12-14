import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-CFG-05 · Configuración › Integraciones: the four cards, the company's own SMTP sender with a test e-mail that really arrives in
 * Mailpit, a failed test with a wrong port, and the switch back to the system sender. Needs the whole stack: `pnpm dev:infra` (Postgres,
 * Redis and Mailpit), the demo data from `pnpm db:seed`, and the worker running (`pnpm nx serve worker`), which sends the test e-mails.
 * The company's mail configuration is removed after.
 */

const prisma = new PrismaClient();
const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://localhost:8025';
const run = Date.now().toString().slice(-6);
const sender = `ventas-${run}@rodalaser.test`;
const recipient = `prueba-${run}@rodalaser.test`;
let companyId = '';

/** The messages Mailpit holds for one recipient. */
async function mailsTo(
  address: string,
): Promise<{ From: { Address: string; Name: string }; Subject: string }[]> {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  if (!response.ok) throw new Error(`Mailpit answered ${response.status}`);
  return (
    (await response.json()) as { messages: { From: { Address: string; Name: string }; Subject: string }[] }
  ).messages;
}

/** Closes the test dialog with its footer button (the header X has the same name). */
async function closeTestDialog(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Enviar correo de prueba' });
  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
  await expect(dialog).toBeHidden();
}

test.beforeAll(async () => {
  companyId = (await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } }))
    .id;
  await prisma.mailSettings.deleteMany({ where: { companyId } });
});

test.afterAll(async () => {
  await prisma.mailSettings.deleteMany({ where: { companyId } });
  await prisma.$disconnect();
});

test(
  'the four cards; a test e-mail through the company SMTP arrives; a wrong port fails; the system sender comes back',
  { tag: ['@HU-CFG-05'] },
  async ({ page }) => {
    test.setTimeout(180_000);
    await login(page);

    // the cards
    await page.goto('/settings/integrations');
    await expect(page.getByRole('heading', { name: 'Integraciones', level: 1 })).toBeVisible();
    await expect(page.getByTestId('integration-siat')).toBeVisible();
    await expect(page.getByTestId('integration-siat-link')).toHaveAttribute('href', '/invoicing/settings');
    await expect(page.getByTestId('integration-whatsapp')).toContainText('Pendiente de proveedor');
    await expect(page.getByTestId('integration-gateway')).toContainText('Pendiente de proveedor');
    await expect(page.getByTestId('integration-mail-state')).toHaveText('Configuración del sistema');
    await expect(page.getByTestId('integration-mail-test-open')).toBeDisabled();

    // the company's own SMTP: Mailpit
    await page.getByTestId('integration-mail-configure').click();
    await page.getByTestId('mail-provider-smtp').click();
    await page.getByTestId('mail-from-name').fill('Rodalaser Ventas');
    await page.getByTestId('mail-from-email').fill(sender);
    await page.getByTestId('mail-smtp-host').fill('localhost');
    await page.getByTestId('mail-smtp-port').fill('1025');
    await page.getByTestId('mail-settings-save').click();
    await expect(page.getByRole('dialog', { name: 'Configuración de correo' })).toBeHidden();
    await expect(page.getByTestId('integration-mail-state')).toHaveText('Sin probar');
    await expect(page.getByTestId('integration-mail-sender')).toContainText(sender);

    // a test e-mail that arrives
    await page.getByTestId('integration-mail-test-open').click();
    await page.getByTestId('mail-test-to').fill(recipient);
    await page.getByTestId('mail-test-send').click();
    await expect(page.getByTestId('mail-test-ok')).toBeVisible({ timeout: 40_000 });
    await expect.poll(async () => (await mailsTo(recipient)).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const [mail] = await mailsTo(recipient);
    expect(mail?.From.Address).toBe(sender);
    expect(mail?.From.Name).toBe('Rodalaser Ventas');
    await closeTestDialog(page);
    await expect(page.getByTestId('integration-mail-state')).toHaveText('Configurado');
    await expect(page.getByTestId('integration-mail-test')).toContainText('Correcto');

    // a wrong port: the test fails with the server's detail
    await page.getByTestId('integration-mail-configure').click();
    await page.getByTestId('mail-smtp-port').fill('1999');
    await page.getByTestId('mail-settings-save').click();
    await expect(page.getByRole('dialog', { name: 'Configuración de correo' })).toBeHidden();
    await page.getByTestId('integration-mail-test-open').click();
    await page.getByTestId('mail-test-to').fill(recipient);
    await page.getByTestId('mail-test-send').click();
    await expect(page.getByTestId('mail-test-failed')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('mail-test-failed')).toContainText('ECONNREFUSED');
    await closeTestDialog(page);
    await expect(page.getByTestId('integration-mail-state')).toHaveText('Requiere atención');

    // back to the system sender: the old results are no longer shown
    await page.getByTestId('integration-mail-configure').click();
    await page.getByTestId('mail-use-system').click();
    await expect(page.getByRole('dialog', { name: 'Configuración de correo' })).toBeHidden();
    await expect(page.getByTestId('integration-mail-state')).toHaveText('Configuración del sistema');
    await expect(page.getByTestId('integration-mail-test')).toContainText('Sin pruebas');
    await expect(page.getByTestId('integration-mail-test-open')).toBeDisabled();
  },
);

test('the Resumen tab shows the e-mail row', { tag: ['@HU-CFG-05'] }, async ({ page }) => {
  await login(page);
  await page.goto('/settings/overview');
  await expect(page.getByText('Correo', { exact: true }).first()).toBeVisible();
});
