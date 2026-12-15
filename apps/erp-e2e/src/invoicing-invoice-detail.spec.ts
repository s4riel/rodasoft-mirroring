import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { login } from './support/auth';
import { invoiceOfSale, resetAdminShifts, sellableCode, sellOne } from './support/invoicing';
import { waitForMail } from './support/mail';

/**
 * HU-FAC-04, HU-FAC-05, HU-FAC-06 · a cash sale at the POS is invoiced by the (simulated) SIAT; its detail shows the products, the
 * payment, the CUF and the SIAT history; the printed invoice is previewed and downloaded as PDF, the XML too; and it is sent to the
 * customer by e-mail (read back from Mailpit) and by WhatsApp (a wa.me link opens in a new tab). Needs the demo data from
 * `pnpm db:seed`, the worker (it issues the invoice and sends the e-mail) and Mailpit. The test closes the administrator's open
 * shifts before and after; the sale and its invoice stay.
 */

const prisma = new PrismaClient();
const run = Date.now().toString().slice(-6);
const RECIPIENT = `factura-${run}@rodalaser.test`;
let code = '';

test.beforeAll(async () => {
  await resetAdminShifts(prisma);
  code = await sellableCode(prisma);
});

test.afterAll(async () => {
  await resetAdminShifts(prisma);
  await prisma.$disconnect();
});

test(
  'the invoice detail shows the SIAT data, previews and downloads the PDF and XML, and is sent by e-mail and WhatsApp',
  { tag: ['@HU-FAC-04', '@HU-FAC-05', '@HU-FAC-06'] },
  async ({ page, context }) => {
    await login(page);
    const sale = await sellOne(page, code);
    const { id } = await invoiceOfSale(prisma, sale);
    // the worker sends the invoice to the simulated SIAT right after the sale
    await expect
      .poll(
        async () =>
          (await prisma.invoice.findUniqueOrThrow({ where: { id }, select: { status: true } })).status,
        { timeout: 30_000 },
      )
      .toBe('VALID');
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id },
      select: { number: true, cuf: true },
    });
    const number = String(invoice.number).padStart(6, '0');

    // ── HU-FAC-04 · the detail ──
    await page.goto(`/invoicing/invoices/${id}`);
    await expect(page.getByRole('heading', { name: `Factura ${number}`, level: 1 })).toBeVisible();
    await expect(page.getByText(`Venta ${sale}`)).toBeVisible();
    await expect(page.getByTestId('invoice-summary')).toContainText('Total facturado');
    await expect(page.getByRole('table', { name: 'Productos de la factura' })).toContainText(code);
    await expect(page.getByRole('region', { name: 'Pago y leyenda' })).toContainText('Efectivo');
    await expect(page.getByTestId('invoice-cuf')).toContainText((invoice.cuf ?? '').slice(0, 6));
    await expect(page.getByRole('region', { name: 'Historial SIAT' })).toContainText('Aceptada por el SIAT');

    // ── HU-FAC-05 · preview and download the PDF, and the XML ──
    await page.getByTestId('invoice-preview').first().click();
    const preview = page.getByRole('dialog', { name: `Factura ${number} · vista previa` });
    await expect(preview.locator('iframe[title="Factura en formato impreso"]')).toBeVisible();
    const [fromPreview] = await Promise.all([
      page.waitForEvent('download'),
      preview.getByTestId('preview-download').click(),
    ]);
    expect(fromPreview.suggestedFilename()).toMatch(/\.pdf$/i);
    expect((await readFile(await fromPreview.path())).subarray(0, 5).toString()).toBe('%PDF-');
    await preview.getByRole('button', { name: 'Cerrar' }).first().click();
    await expect(preview).toBeHidden();

    const [xml] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('invoice-download-xml').click(),
    ]);
    expect(xml.suggestedFilename()).toMatch(/\.xml$/i);
    expect(await readFile(await xml.path(), 'utf8')).toContain(invoice.cuf ?? '');

    // ── HU-FAC-06 · send by e-mail and WhatsApp ──
    // wa.me is a real site: answer it locally so the test needs no internet
    await context.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (route) =>
      route.fulfill({ status: 200, body: 'WhatsApp' }),
    );
    await page.getByTestId('invoice-send-open').click();
    const send = page.getByRole('dialog').filter({ has: page.locator('#invoice-send-email') });
    await send.locator('#invoice-send-email').fill(RECIPIENT);
    await send.locator('#invoice-send-phone').fill('71234567');
    const [whatsapp] = await Promise.all([
      page.waitForEvent('popup'),
      send.getByTestId('invoice-send').click(),
    ]);
    await expect(page.getByText('Factura enviada por correo')).toBeVisible();
    await expect(page.getByText('Abrimos WhatsApp con el mensaje listo')).toBeVisible();
    await expect.poll(() => whatsapp.url()).toMatch(/wa\.me\/\d+/);
    await whatsapp.close();

    const mail = await waitForMail(RECIPIENT);
    expect(mail.Subject).toContain(number);
    expect(mail.Attachments).toBeGreaterThanOrEqual(1);
  },
);
