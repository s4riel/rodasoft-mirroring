import { PrismaClient } from '@prisma/client';
import { currentVatBookPeriod } from '@rodasoft/domain';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { at, cleanSalesFixture, createLimitedUser, createSalesFixture, DAY, MONTH, removeLimitedUser, type LimitedUser, type ReportsFixture } from './support/reports-data';

/**
 * HU-REP-05, HU-REP-06 · Reportes › Fiscal and Auditoría. The test takes the four sales of March 2026 (see support/reports-data.ts) and gives
 * S3 a cancelled invoice (approved by a throwaway person), S1 an invoice the SIAT rejected and S2 one still waiting to be sent; it also writes
 * the audit rows of that person and of the administrator. March 2026 has no demo data, so the lists are exactly those. Needs the demo data from
 * `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
const RANGE = `from=${MONTH.from}&to=${MONTH.to}`;
const TAG = 'auditor';
let f: ReportsFixture;
let auditor: LimitedUser;

test.beforeAll(async () => {
  f = await createSalesFixture(prisma, EMAIL);
  auditor = await createLimitedUser(prisma, f.companyId, TAG, ['reports.finance.view']);
  const invoice = (saleKey: 'S1' | 'S2' | 'S3', branchId: string, status: 'PENDING' | 'REJECTED' | 'CANCELLED', total: string, extra: Record<string, unknown> = {}) =>
    prisma.invoice.create({
      data: { companyId: f.companyId, saleId: f.sales[saleKey], branchId, status, total, customerTaxName: `Cliente ${saleKey}`, customerDocumentType: 1, customerDocumentNumber: '123', createdAt: at(DAY), ...extra },
    });
  await invoice('S3', f.b0.id, 'CANCELLED', '20.00', { number: 9001, cancelledAt: at('2026-03-10'), cancellationReasonCode: 1 });
  await invoice('S2', f.b1.id, 'PENDING', '30.00');
  await invoice('S1', f.b0.id, 'REJECTED', '40.00', { rejectionMessage: 'NIT inválido', lastAttemptAt: at(DAY, 13) });
  await prisma.auditLog.createMany({
    data: [
      { companyId: f.companyId, userId: auditor.id, action: 'sales.sale.cancellation-approve', entity: 'Sale', entityId: f.sales.S3, before: { status: 'CANCELLATION_PENDING', passwordHash: 'secreto-no-visible' }, after: { status: 'CANCELLED' }, ip: '10.1.2.3', createdAt: at('2026-03-10') },
      { companyId: f.companyId, userId: f.userId, action: 'sales.sale.created', entity: 'Sale', entityId: f.sales.S2, createdAt: at('2026-03-04') },
      { companyId: f.companyId, userId: f.userId, action: 'auth.login', createdAt: at('2026-03-02') },
    ],
  });
});

test.afterAll(async () => {
  await cleanSalesFixture(prisma, f.companyId);
  await removeLimitedUser(prisma, f.companyId, TAG);
  await prisma.$disconnect();
});

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 2 });
/** A page of the reports menu (the section nav beside the report). */
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Reportes', exact: true }).getByRole('link', { name, exact: true });
const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
const pickAudit = async (page: Page, field: string, option: string) => {
  await page.locator(`#audit-${field}`).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

/** Every option of the open menu is one line: none taller than the others and none clipped (the long action labels are the test). */
async function expectOneLine(page: Page) {
  const options = page.locator('[role=option]:visible');
  const heights = await options.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
  expect(heights.length).toBeGreaterThan(0);
  expect(Math.max(...heights)).toBeLessThanOrEqual(Math.min(...heights) + 1);
  const clipped = await options.evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).length);
  expect(clipped).toBe(0);
}

test('the fiscal menu opens the VAT books, the cancelled invoices and the ones not issued', { tag: ['@HU-REP-05'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/fiscal/vat-books');
  await expect(heading(page, 'Libros de IVA')).toBeVisible();
  await tab(page, 'Facturas anuladas').click();
  await expect(heading(page, 'Facturas anuladas')).toBeVisible();
  await tab(page, 'No emitidas en SIAT').click();
  await expect(heading(page, 'Facturas no emitidas en SIAT')).toBeVisible();
  await tab(page, 'Libros de IVA').click();
  await expect(page).toHaveURL(/\/reports\/fiscal\/vat-books/);
});

test('the VAT books page downloads the file of Invoicing and marks the open month as a draft', { tag: ['@HU-REP-05'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/fiscal/vat-books');
  await expect(page.getByTestId('vat-books-filters')).toContainText('Libro');
  await expect(page.locator('#vat-book')).toContainText('Libro de ventas');
  await expect(page.locator('#vat-format')).toContainText('Excel');

  const period = currentVatBookPeriod(new Date());
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('vat-books-download').click()]);
  // the month is still open, so it is a draft and the name says so, like the file of Facturación
  expect(download.suggestedFilename()).toBe(`libro-ventas-${period}-BORRADOR.xlsx`);
  await expect(page.getByTestId('vat-books-draft')).toBeVisible();

  await page.locator('#vat-book').click();
  await page.getByRole('option', { name: 'Libro de compras', exact: true }).click();
  const [purchases] = await Promise.all([page.waitForEvent('download'), page.getByTestId('vat-books-download').click()]);
  expect(purchases.suggestedFilename()).toBe(`libro-compras-${period}-BORRADOR.xlsx`);
});

test('cancelled invoices show the reason, the amount and who approved the cancellation', { tag: ['@HU-REP-05'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/fiscal/cancelled?${RANGE}`);

  await expect(heading(page, 'Facturas anuladas')).toBeVisible();
  await expect(page.getByTestId('kpi-cancelled-count')).toContainText('1');
  await expect(page.getByTestId('kpi-cancelled-amount')).toContainText('Bs 20,00');
  const row = rowOf(page, 'E2E-RS-S3');
  await expect(row).toContainText('9001');
  await expect(row).toContainText('Cliente S3');
  await expect(row).toContainText('Bs 20,00');
  await expect(row).toContainText(f.b0.name);
  // the person who approved it, from the audit log
  await expect(row).toContainText(auditor.name);
  // S1's invoice was rejected, not cancelled
  await expect(rowOf(page, 'E2E-RS-S1')).toHaveCount(0);
});

test('"No emitidas en SIAT" lists the rejected and the waiting invoices with the error', { tag: ['@HU-REP-05'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/fiscal/unissued?${RANGE}`);

  await expect(heading(page, 'Facturas no emitidas en SIAT')).toBeVisible();
  await expect(page.getByTestId('kpi-unissued-count')).toContainText('2');
  await expect(page.getByTestId('kpi-unissued-pending')).toContainText('1');
  const rejected = rowOf(page, 'E2E-RS-S1');
  await expect(rejected).toContainText('NIT inválido');
  await expect(rejected).toContainText('Bs 40,00');
  const waiting = rowOf(page, 'E2E-RS-S2');
  await expect(waiting).toContainText('Bs 30,00');
  await expect(waiting).toContainText(f.b1.name);
  // a cancelled invoice is not "not issued"
  await expect(rowOf(page, 'E2E-RS-S3')).toHaveCount(0);
});

test('the audit log lists the events of the range and can be filtered by user', { tag: ['@HU-REP-06'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/audit?${RANGE}`);

  await expect(heading(page, 'Bitácora de auditoría')).toBeVisible();
  await expect(page.getByTestId('audit-filters')).toBeVisible();
  const table = page.getByRole('table', { name: 'Bitácora de auditoría' });
  await expect(table.getByRole('row')).toHaveCount(4);

  await pickAudit(page, 'user', auditor.name);
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(rowOf(page, 'Ventas y POS · anulación aprobada')).toContainText(auditor.name);
  await expect(rowOf(page, 'Acceso · inicio de sesión')).toHaveCount(0);
});

test('the audit filters by entity and by action with Spanish labels, one line per option', { tag: ['@HU-REP-06'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/audit?${RANGE}`);
  const table = page.getByRole('table', { name: 'Bitácora de auditoría' });
  await expect(table.getByRole('row')).toHaveCount(4);

  await page.locator('#audit-entity').click();
  await expect(page.locator('[role=option]:visible', { hasText: 'Venta' })).toHaveCount(1);
  await expectOneLine(page);
  await page.locator('[role=option]:visible', { hasText: 'Venta' }).click();
  await expect(page).toHaveURL(/entity=Sale/);
  await expect(table.getByRole('row')).toHaveCount(3);

  await page.locator('#audit-action').click();
  await expect(page.getByRole('option', { name: 'Ventas y POS · anulación aprobada', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Ventas y POS · creación', exact: true })).toBeVisible();
  await expectOneLine(page);
  const labels = await page.locator('[role=option]:visible').allInnerTexts();
  // no raw keys in the menu
  expect(labels.filter((label) => /^[a-z]+\.[a-z.-]+$/.test(label.trim()))).toEqual([]);
  await page.getByRole('option', { name: 'Ventas y POS · creación', exact: true }).click();
  await expect(page).toHaveURL(/action=sales\.sale\.created/);
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(rowOf(page, 'Ventas y POS · creación')).toContainText('Venta');
});

test('an event opens a drawer with the before and after, and no secrets', { tag: ['@HU-REP-06'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/audit?${RANGE}&action=sales.sale.cancellation-approve`);

  await rowOf(page, 'Ventas y POS · anulación aprobada').click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('Ventas y POS · anulación aprobada');
  await expect(drawer).toContainText(auditor.name);
  await expect(drawer).toContainText('Venta');
  await expect(drawer).toContainText('10.1.2.3');
  await expect(drawer.getByTestId('audit-before')).toContainText('CANCELLATION_PENDING');
  await expect(drawer.getByTestId('audit-after')).toContainText('CANCELLED');
  // the password hash the row carried never reaches the screen
  await expect(drawer).not.toContainText('secreto-no-visible');
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await expect(drawer).toHaveCount(0);
});

test('the audit log is read-only: it offers filters and a detail, nothing to edit or delete', { tag: ['@HU-REP-06'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/audit?${RANGE}`);
  await expect(page.getByRole('table', { name: 'Bitácora de auditoría' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Eliminar|Borrar|Editar/ })).toHaveCount(0);
});
