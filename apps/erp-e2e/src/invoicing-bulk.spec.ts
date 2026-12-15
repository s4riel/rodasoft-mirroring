import { PrismaClient } from '@prisma/client';
import { expect, Page, test } from '@playwright/test';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';
import { login } from './support/auth';
import { BRANCH, invoiceOfSale, resetAdminShifts, sellableCode, sellOne } from './support/invoicing';
import { mailsTo } from './support/mail';

/**
 * HU-FAC-03 · two cash sales at the POS are invoiced by the (simulated) SIAT; in Facturas both are ticked, downloaded together as a
 * ZIP of PDFs and as a ZIP of XMLs, and e-mailed to their customer in one go (read back from Mailpit). Needs the demo data from
 * `pnpm db:seed`, the worker (it issues the invoices and sends the e-mails) and Mailpit. The sales are made for the final consumer;
 * the test then gives them a customer with an e-mail straight in the database, which is what "send to the customer" reads. The
 * customer is removed at the end only if no sale keeps it; the sales and invoices stay.
 */

const prisma = new PrismaClient();
const run = Date.now().toString().slice(-6);
const EMAIL = `cliente-${run}@rodalaser.test`;
const CUSTOMER = `Cliente Masivo E2E ${run}`;
let code = '';

/** Sells one more unit in the POS that sellOne left open, and returns the sale number. */
async function sellAgain(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/sales\/pos$/);
  await page.keyboard.press('F2');
  const search = page.getByRole('searchbox', { name: 'Buscar producto' });
  await search.fill(code);
  await expect(page.locator('rs-pos-result-row').first()).toContainText(code);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/checkout/items') && r.request().method() === 'POST'),
    search.press('Enter'),
  ]);
  await expect(
    page.getByRole('complementary', { name: 'Venta actual' }).locator('rs-pos-cart-line'),
  ).toHaveCount(1);
  await page.keyboard.press('F9');
  const payment = page.getByRole('dialog', { name: 'Cobrar venta' });
  await expect(payment).toBeVisible();
  await payment.locator('.quick rs-filter-chip button').first().click();
  await page.keyboard.press('Enter');
  const done = page.getByRole('dialog', { name: 'Venta completada' });
  await expect(done).toBeVisible();
  const number =
    (await done.getByTestId('sale-subtitle').textContent())?.match(/V-(?:[A-Z0-9]+-)?\d{6}/)?.[0] ?? '';
  expect(number).not.toBe('');
  await done.getByTestId('sale-new').click();
  return number;
}

const isValid = async (id: string) =>
  (await prisma.invoice.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

test.beforeAll(async () => {
  await resetAdminShifts(prisma);
  code = await sellableCode(prisma);
});

test.afterAll(async () => {
  await resetAdminShifts(prisma);
  await prisma.customer.deleteMany({
    where: { name: { startsWith: 'Cliente Masivo E2E' }, sales: { none: {} } },
  });
  await prisma.$disconnect();
});

test(
  'two invoices are ticked, downloaded as PDF and XML ZIPs and e-mailed to their customer',
  { tag: ['@HU-FAC-03'] },
  async ({ page }) => {
    await login(page);
    const sales = [await sellOne(page, code)];
    sales.push(await sellAgain(page));
    const invoices = [await invoiceOfSale(prisma, sales[0]), await invoiceOfSale(prisma, sales[1])];
    for (const invoice of invoices)
      await expect.poll(() => isValid(invoice.id), { timeout: 30_000 }).toBe('VALID');

    // "send to the customer" uses the e-mail of the sale's customer
    const branch = await prisma.branch.findFirstOrThrow({
      where: { name: BRANCH },
      select: { companyId: true },
    });
    const customer = await prisma.customer.create({
      data: {
        companyId: branch.companyId,
        name: CUSTOMER,
        documentType: 1,
        documentNumber: `77${run}`,
        email: EMAIL,
      },
    });
    await prisma.sale.updateMany({ where: { number: { in: sales } }, data: { customerId: customer.id } });

    await page.goto('/invoicing');
    const rowOf = (sale: string) => page.locator('rs-doc-table tbody tr').filter({ hasText: sale });
    for (const sale of sales) {
      await expect(rowOf(sale)).toContainText('Válida');
      await rowOf(sale).getByRole('checkbox').check();
    }
    const bar = page.getByTestId('invoice-bulk-bar');
    await expect(bar).toContainText('2 facturas seleccionadas');

    // one ZIP per format, with one file per invoice
    for (const [format, extension] of [
      ['PDF', '.pdf'],
      ['XML', '.xml'],
    ] as const) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        bar.getByRole('button', { name: `Descargar ${format}` }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(`facturas-${format.toLowerCase()}.zip`);
      const zip = await JSZip.loadAsync(await readFile(await download.path()));
      const files = Object.keys(zip.files).filter((name) => name.toLowerCase().endsWith(extension));
      expect(files).toHaveLength(2);
      await expect(page.getByText('Descarga lista').last()).toBeVisible();
    }

    await bar.getByRole('button', { name: 'Enviar al cliente' }).click();
    await expect(page.getByText('2 facturas enviadas')).toBeVisible();
    await expect.poll(async () => (await mailsTo(EMAIL)).length, { timeout: 45_000 }).toBe(2);
  },
);
