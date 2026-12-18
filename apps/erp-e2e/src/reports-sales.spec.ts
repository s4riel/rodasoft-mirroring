import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { cleanSalesFixture, createSalesFixture, DAY, MONTH, type ReportsFixture } from './support/reports-data';

/**
 * HU-REP-01, HU-REP-07 · Reportes › Ventas. The test writes four sales and one return of the demo company in March 2026, a month with no
 * demo data, so the figures are exactly those: net sales Bs 50,00 (S1 Bs 40 in branch 1, S2 Bs 30 in branch 2, less one returned unit of Bs 20;
 * S3 is cancelled and never counts), and Bs 20,00 the month before (S4). Needs the demo data from `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let f: ReportsFixture;
let legalName = '';
let nit = '';

const RANGE = `from=${MONTH.from}&to=${MONTH.to}`;

test.beforeAll(async () => {
  f = await createSalesFixture(prisma, EMAIL);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: f.companyId }, select: { legalName: true, nit: true } });
  legalName = company.legalName;
  nit = company.nit;
});

test.afterAll(async () => {
  await cleanSalesFixture(prisma, f.companyId);
  await prisma.$disconnect();
});

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 2 });
/** A page of the reports menu (the section nav beside the report). */
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Reportes', exact: true }).getByRole('link', { name, exact: true });
const rowOf = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
const pick = async (page: Page, filter: string, option: string) => {
  await page.locator(`#report-${filter}`).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

test('the sales menu opens the four reports', { tag: ['@HU-REP-01', '@HU-REP-07'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  await expect(tab(page, 'Resumen')).toBeVisible();
  await tab(page, 'Medios de pago').click();
  await expect(heading(page, 'Ventas por medio de pago')).toBeVisible();
  await tab(page, 'Vs. mes anterior').click();
  await expect(heading(page, 'Sucursales contra el mes anterior')).toBeVisible();
  await tab(page, 'Reporte diario').click();
  await expect(heading(page, 'Reporte diario de ventas')).toBeVisible();
  await tab(page, 'Resumen').click();
  await expect(heading(page, 'Ventas netas')).toBeVisible();
  await expect(page).toHaveURL(/\/reports\/sales\/summary/);
});

test('the summary shows the net sales, the average ticket and a row per branch', { tag: ['@HU-REP-01'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/summary?${RANGE}`);

  await expect(heading(page, 'Ventas netas')).toBeVisible();
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 50,00');
  // S1 and S2 count, the cancelled S3 does not
  await expect(page.getByTestId('kpi-sales-count')).toContainText('2');
  // the average ticket is what each sale was worth before returns: (Bs 40 + Bs 30) / 2
  await expect(page.getByTestId('kpi-average-ticket')).toContainText('Bs 35,00');
  await expect(page.locator('rs-bar-chart')).toBeVisible();

  // S1 of the first branch: Bs 40 less the returned Bs 20; S2 of the second: Bs 30
  const first = rowOf(page, f.b0.name);
  await expect(first).toContainText('Bs 40,00');
  await expect(first).toContainText('Bs 20,00');
  await expect(rowOf(page, f.b1.name)).toContainText('Bs 30,00');
  // the cost of sales is shown to whoever holds inventory.costs.view (the administrator)
  await expect(page.getByRole('columnheader', { name: 'Margen', exact: true })).toBeVisible();
});

test('grouping by product and filtering by origin change the rows', { tag: ['@HU-REP-01'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/summary?${RANGE}`);
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 50,00');

  await pick(page, 'groupBy', 'Producto');
  await expect(page.getByRole('columnheader', { name: 'Producto', exact: true })).toBeVisible();
  await expect(rowOf(page, f.p1.code)).toBeVisible();
  await expect(rowOf(page, f.p2.code)).toBeVisible();
  await expect(page).toHaveURL(/groupBy=product/);

  // only the orders: S2, Bs 30
  await pick(page, 'origin', 'Pedidos');
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 30,00');
  await expect(page.getByTestId('kpi-sales-count')).toContainText('1');
  await expect(rowOf(page, f.p1.code)).toHaveCount(0);
  await expect(page).toHaveURL(/origin=ORDER/);

  // only the point of sale: S1 less its return
  await pick(page, 'origin', 'Punto de venta');
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 20,00');
});

test('compare with the previous period adds the previous month and its variation', { tag: ['@HU-REP-01'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/summary?${RANGE}`);
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 50,00');
  await expect(page.getByRole('columnheader', { name: 'Período anterior', exact: true })).toHaveCount(0);

  await page.locator('rs-switch .track').click();
  await expect(page.getByRole('columnheader', { name: 'Período anterior', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Variación', exact: true })).toBeVisible();
  // February: S4, Bs 20 of the first branch; the second branch sold nothing then
  await expect(rowOf(page, f.b0.name)).toContainText('Bs 20,00');
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 50,00');
});

test('payment methods split cash, digital and credit', { tag: ['@HU-REP-07'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/payment-methods?${RANGE}`);

  await expect(heading(page, 'Ventas por medio de pago')).toBeVisible();
  // S1 cash Bs 50 less Bs 10 of change; S2 by QR; S3 was on credit but is cancelled
  await expect(page.getByTestId('kpi-cash')).toContainText('Bs 40,00');
  await expect(page.getByTestId('kpi-digital')).toContainText('Bs 30,00');
  await expect(page.getByTestId('kpi-credit')).toContainText('Bs 0,00');
  await expect(rowOf(page, 'Efectivo')).toContainText('Bs 40,00');
  await expect(rowOf(page, 'QR')).toContainText('Bs 30,00');
});

test('branch against the previous month compares each branch with the same days of February', { tag: ['@HU-REP-07'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/branch-month?${RANGE}`);

  await expect(heading(page, 'Sucursales contra el mes anterior')).toBeVisible();
  await expect(page.getByTestId('kpi-net-sales')).toContainText('Bs 50,00');
  // first branch: Bs 20 this month and Bs 20 in February; second: Bs 30 against nothing
  await expect(rowOf(page, f.b0.name)).toContainText('Bs 20,00');
  await expect(rowOf(page, f.b1.name)).toContainText('Bs 30,00');
  await expect(page.getByRole('columnheader', { name: /^Mes anterior/ })).toBeVisible();
});

test('the daily report lists the sales of the day and opens the print page', { tag: ['@HU-REP-07'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/sales/daily?from=${DAY}&to=${DAY}`);

  await expect(heading(page, 'Reporte diario de ventas')).toBeVisible();
  // the one sale of March 3 (S1, Bs 40 in cash) and its payment-method line
  await expect(page.getByTestId('kpi-sales-count')).toContainText('1');
  await expect(rowOf(page, 'E2E-RS-S1')).toContainText('Bs 40,00');
  await expect(rowOf(page, 'E2E-RS-S2')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Exportar' })).toBeEnabled();
});

test('the print page carries the company, the NIT, the branch and "Montos en Bs"', { tag: ['@HU-REP-07'] }, async ({ page }) => {
  // the page prints by itself once loaded: the stub keeps the dialog from blocking the run
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed += 1;
    };
  });
  await login(page);
  await page.goto(`/reports/sales/daily/print?from=${DAY}&to=${DAY}&branchId=${f.b0.id}`);

  await expect(page.getByRole('heading', { name: 'Reporte diario de ventas', level: 1 })).toBeVisible();
  await expect(page.getByTestId('daily-print-company')).toContainText(legalName);
  await expect(page.getByTestId('daily-print-company')).toContainText(`NIT ${nit}`);
  await expect(page.locator('.day')).toContainText(f.b0.name);
  await expect(page.locator('.day')).toContainText('Montos en Bs');
  await expect(page.getByRole('table', { name: 'Ventas del día' })).toContainText('E2E-RS-S1');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBeGreaterThan(0);
  // the shell is not drawn: this page is for the paper
  await expect(page.locator('rs-shell')).toHaveCount(0);
  await expect(page.getByTestId('daily-print')).toBeVisible();
});
