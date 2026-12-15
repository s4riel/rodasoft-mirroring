import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-COM-01, 02, 07, 08, 09, 10 · Purchasing: a domestic supplier is created with "Guardar y crear otro" (the form comes back empty,
 * still domestic), a foreign supplier is created next, both show up in the list with its totals per currency, the file of the
 * foreign one opens "Nueva orden" with the supplier selected and the rate 6,96, the draft takes its number, it is sent to
 * approval, the list shows "Por aprobar", and the detail has the timeline and the print page.
 * Needs the demo data from `pnpm db:seed`. It creates its own suppliers and order and removes them afterwards.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const PREFIX = 'E2E Compras';
const DOMESTIC = `${PREFIX} Nacional`;
const FOREIGN = `${PREFIX} Exterior`;
// a NIT the simulated SIN knows (it only refuses the ones that start with 999)
const NIT = `1${String(Date.now()).slice(-9)}`;

const prisma = new PrismaClient();
let companyId = '';
let productCode = '';

async function cleanup() {
  if (!companyId) return;
  const suppliers = await prisma.supplier.findMany({
    where: { companyId, name: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = suppliers.map((supplier) => supplier.id);
  const orders = await prisma.purchaseOrder.findMany({
    where: { companyId, supplierId: { in: ids } },
    select: { id: true },
  });
  await prisma.approvalRequest.deleteMany({
    where: { companyId, type: 'PURCHASE_ORDER', subjectId: { in: orders.map((order) => order.id) } },
  });
  await prisma.purchaseOrder.deleteMany({ where: { companyId, supplierId: { in: ids } } });
  await prisma.supplierDocument.deleteMany({ where: { companyId, supplierId: { in: ids } } });
  await prisma.supplier.deleteMany({ where: { companyId, id: { in: ids } } });
}

test.beforeAll(async () => {
  const membership = await prisma.membership.findFirstOrThrow({
    where: { user: { email: EMAIL }, company: { slug: 'rodalaser' } },
    select: { companyId: true },
  });
  companyId = membership.companyId;
  await prisma.country.upsert({
    where: { companyId_code: { companyId, code: 'SE' } },
    update: {},
    create: { companyId, code: 'SE', name: 'Suecia' },
  });
  const product = await prisma.product.findFirstOrThrow({
    where: { companyId, status: 'ACTIVE' },
    orderBy: { manufacturerCode: 'asc' },
  });
  productCode = product.manufacturerCode;
  await cleanup();
});

test.afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test(
  'suppliers are created and listed, and an order is drafted, sent to approval and printed',
  { tag: ['@HU-COM-01', '@HU-COM-02', '@HU-COM-07', '@HU-COM-08', '@HU-COM-09', '@HU-COM-10'] },
  async ({ page }) => {
    // the print dialog would block the page: it is only checked that it is asked for
    await page.context().addInitScript(() => {
      (window as unknown as { __printed: number }).__printed = 0;
      window.print = () => {
        (window as unknown as { __printed: number }).__printed += 1;
      };
    });
    await login(page);

    // ── CO-03 · a domestic supplier, "Guardar y crear otro" ──
    await page.goto('/purchasing/suppliers');
    await page.getByTestId('suppliers-new').click();
    await expect(page.getByRole('heading', { name: 'Nuevo proveedor', exact: true })).toBeVisible();
    await page.locator('#supplier-name').fill(DOMESTIC);
    await page.locator('#supplier-nit').fill(NIT);
    await expect(page.getByTestId('preview-name')).toHaveText(DOMESTIC);
    await expect(page.getByTestId('preview-identification')).toHaveText(NIT);
    await expect(page.getByTestId('preview-currency')).toHaveText('Bs');
    await expect(page.getByTestId('preview-balance')).toHaveText('Bs 0,00');
    await page.getByTestId('supplier-check-nit').click();
    await expect(page.getByText('El SIAT reconoce este NIT.')).toBeVisible();
    await page.getByTestId('supplier-save-another').click();
    await expect(page.getByText(/Proveedor PR-\d+ creado/).first()).toBeVisible();
    // the form is ready for the next one, still domestic
    await expect(page.locator('#supplier-name')).toHaveValue('');
    await expect(page.locator('#supplier-nit')).toHaveValue('');
    await expect(page.getByTestId('preview-name')).toHaveText('Nombre del proveedor');

    // ── CO-03b · a foreign supplier ──
    await page.locator('rs-radio-card', { hasText: 'Exterior' }).click();
    await expect(page.locator('#supplier-nit')).toHaveCount(0);
    await expect(page.getByTestId('preview-currency')).toHaveText('USD');
    await expect(page.getByTestId('preview-term')).toHaveText('50 % anticipo');
    await page.locator('#supplier-name').fill(FOREIGN);
    await page.locator('#supplier-country').click();
    await page.getByRole('option', { name: 'Suecia' }).click();
    await page.getByTestId('supplier-save').click();

    // ── CO-02 · the file of the foreign supplier ──
    await expect(page.getByTestId('supplier-code')).toHaveText(/PR-\d+/);
    await expect(page.getByText('Exterior · USD')).toBeVisible();
    await expect(page.getByText('Sin NIT (exterior)').first()).toBeVisible();
    await expect(page.getByText('Saldo por pagar').first()).toBeVisible();

    // ── CO-01 · the list shows both, each currency apart ──
    await page.goto('/purchasing/suppliers');
    await page.getByLabel('Buscar proveedores').fill(PREFIX);
    await expect(page.getByRole('link', { name: /PR-\d+/ })).toHaveCount(2);
    await expect(page.getByText(DOMESTIC)).toBeVisible();
    await expect(page.getByText(FOREIGN)).toBeVisible();
    await expect(page.getByText('Nacional · Bs')).toBeVisible();
    await expect(page.getByText('Exterior · USD')).toBeVisible();
    await expect(page.getByRole('cell', { name: '2 proveedores' })).toBeVisible();

    // ── CO-05 · "Nueva orden" from the file, in USD with the rate 6,96 ──
    await page
      .getByRole('link', { name: /PR-\d+/ })
      .last()
      .click();
    await page.getByTestId('supplier-new-order').click();
    await expect(page.getByTestId('order-rate')).toHaveValue('Bs 6,9600 por USD');
    await expect(page.locator('#order-term')).toHaveValue('50 % anticipo (del proveedor)');
    const delivery = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    await page.locator('#order-expected').fill(delivery);
    await page.locator('#order-product').fill(productCode);
    await page.locator('#order-product-results button').first().click();
    await page.getByLabel(/Cantidad de /).fill('10');
    await page.getByLabel(/Costo unitario de /).fill('12,5');
    await expect(page.getByTestId('order-total')).toHaveText('USD 125,00');

    // the draft takes its number, and sending it to approval makes it "Por aprobar"
    await page.getByTestId('order-save-draft').click();
    await expect(page.getByRole('heading', { name: /Orden OC-(?:[A-Z0-9]+-)?\d+/ })).toBeVisible();
    await expect(page.getByTestId('order-status')).toContainText('Borrador');
    await page.getByTestId('order-send-approval').click();
    await expect(page.getByTestId('order-status')).toContainText('Por aprobar');
    await expect(page.getByText('Esperando a Gerencia').first()).toBeVisible();

    // ── CO-06 · timeline, indicators and lines ──
    const timeline = page.locator('rs-status-timeline');
    for (const step of ['Borrador', 'Por aprobar', 'Aprobada', 'Enviada al proveedor', 'Recibida'])
      await expect(timeline).toContainText(step);
    await expect(page.getByTestId('order-kpi-total')).toContainText('USD 125,00');
    await expect(page.locator('rs-doc-table')).toContainText(productCode);
    await expect(page.getByTestId('order-edit')).toHaveCount(0);

    // ── CO-04 · the list shows it as "Por aprobar" with the total in its own currency ──
    const orderNumber =
      (await page.getByRole('heading', { name: /Orden OC-(?:[A-Z0-9]+-)?\d+/ }).textContent())?.match(
        /OC-(?:[A-Z0-9]+-)?\d+/,
      )?.[0] ?? '';
    await page.goto('/purchasing/orders');
    await page.getByLabel('Buscar órdenes de compra').fill(orderNumber);
    // the order is on the first page already: wait for the filtered list, or the link is clicked on a row being redrawn
    await expect(page.getByText('1–1 de 1 orden')).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(orderNumber) });
    await expect(row).toContainText('Por aprobar');
    await expect(row).toContainText('USD 125,00');
    await expect(page.getByText('USD 125,00').last()).toBeVisible();

    // ── print ──
    await row.getByRole('link', { name: orderNumber }).click();
    const [printPage] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByTestId('order-print').click(),
    ]);
    await expect(printPage.getByText('Orden de compra').first()).toBeVisible();
    await expect(printPage.getByText(orderNumber).first()).toBeVisible();
    await expect
      .poll(() => printPage.evaluate(() => (window as unknown as { __printed?: number }).__printed ?? 0))
      .toBeGreaterThanOrEqual(1);
  },
);
