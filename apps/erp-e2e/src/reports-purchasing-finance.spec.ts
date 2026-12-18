import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { hash } from 'argon2';
import { login } from './support/auth';
import { cleanPurchasing, createSupplier, E2E_PREFIX, scope, type Scope } from './support/purchasing';

/**
 * HU-REP-03, HU-REP-04 · Reportes › Compras and Finanzas. The test writes a supplier, a registered purchase invoice (Bs 1.234,50) and a paid
 * supplier payment (Bs 100,00 against it) on a day of January 2026, a month with no demo data, so the figures of the reports are exactly
 * those: purchases by supplier, the aging of the payables (Bs 1.134,50 left), a cash flow with only outflows (net Bs -100,00). A throwaway
 * role with `reports.finance.view` and no `inventory.costs.view` checks the gross-profit gate. Needs the demo data from `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let s: Scope;

const RANGE = 'from=2026-01-01&to=2026-01-31';
const DAY = new Date('2026-01-07T00:00:00Z');
const INVOICE_TOTAL = 'Bs 1.234,50';
const PAID = 'Bs 100,00';
const LEFT = 'Bs 1.134,50';

const LIMITED_EMAIL = `e2e-reports-nocost-${String(Date.now()).slice(-6)}@rodalaser.test`;
const LIMITED_PASSWORD = 'Clave.E2E.2026';
const LIMITED_ROLE = 'e2e-reports-nocost';

let supplierName = '';

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await cleanPurchasing(prisma, s.companyId);
  const account =
    (await prisma.paymentAccount.findFirst({ where: { companyId: s.companyId, currency: 'BOB', status: 'ACTIVE' }, select: { id: true } })) ??
    (await prisma.paymentAccount.create({ data: { companyId: s.companyId, name: 'Cuenta E2E', bankName: 'Banco Unión', accountNumber: '10000011112222', currency: 'BOB' } }));

  const supplier = await createSupplier(prisma, s, 'Reportes');
  supplierName = supplier.name;
  const invoice = await prisma.purchaseInvoice.create({
    data: {
      companyId: s.companyId,
      supplierId: supplier.id,
      invoiceNumber: `E2E-${String(Date.now()).slice(-6)}`,
      date: DAY,
      currency: 'BOB',
      exchangeRate: '1',
      total: '1234.50',
      withVatCredit: false,
      vatCredit: '0',
      status: 'REGISTERED',
      dueDate: DAY,
      paymentTermDays: 0,
      createdById: s.userId,
    },
  });
  await prisma.supplierPayment.create({
    data: {
      companyId: s.companyId,
      number: `PAG-E2E-${String(Date.now()).slice(-6)}`,
      supplierId: supplier.id,
      date: DAY,
      currency: 'BOB',
      exchangeRate: '1',
      paymentAccountId: account.id,
      method: 'TRANSFER',
      total: '100.00',
      status: 'PAID',
      paidAt: DAY,
      paidById: s.userId,
      createdById: s.userId,
      allocations: { create: [{ companyId: s.companyId, invoiceId: invoice.id, amount: '100.00' }] },
    },
  });

  // a role that sees the finance reports but not costs, and a person who holds it
  const role = await prisma.role.create({ data: { companyId: s.companyId, key: LIMITED_ROLE, name: 'E2E Finanzas sin costos' } });
  await prisma.rolePermission.createMany({ data: [{ roleId: role.id, permissionKey: 'reports.finance.view' }] });
  const user = await prisma.user.create({ data: { email: LIMITED_EMAIL, name: 'E2E sin costos', passwordHash: await hash(LIMITED_PASSWORD) } });
  await prisma.membership.create({ data: { companyId: s.companyId, userId: user.id, roleId: role.id, allBranches: true, status: 'ACTIVE' } });
});

test.afterAll(async () => {
  const user = await prisma.user.findUnique({ where: { email: LIMITED_EMAIL }, select: { id: true } });
  if (user) {
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
    await prisma.membership.deleteMany({ where: { userId: user.id } });
    await prisma.auditLog.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
  await prisma.role.deleteMany({ where: { companyId: s.companyId, key: LIMITED_ROLE } });
  await cleanPurchasing(prisma, s.companyId);
  await prisma.$disconnect();
});

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 2 });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Reportes del área' }).getByRole('link', { name });

test('Compras opens purchases by supplier and its "Por recibir" tab', { tag: ['@HU-REP-03'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  await page.getByRole('navigation', { name: 'Áreas de Reportes' }).getByRole('link', { name: 'Compras' }).click();

  await expect(heading(page, 'Compras por proveedor')).toBeVisible();
  await expect(page.locator('rs-date-range-picker')).toBeVisible();
  await tab(page, 'Por recibir').click();
  await expect(heading(page, 'Mercadería por recibir')).toBeVisible();
  // a snapshot of the open orders: the range does not filter it
  await expect(page.locator('rs-date-range-picker')).toHaveCount(0);
  await expect(page).toHaveURL(/\/reports\/purchasing\/to-receive/);
});

test('purchases by supplier shows the invoice figures', { tag: ['@HU-REP-03'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/purchasing/by-supplier?${RANGE}`);

  await expect(heading(page, 'Compras por proveedor')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: supplierName });
  await expect(row).toContainText(INVOICE_TOTAL);
  await expect(page.getByTestId('kpi-total-purchased')).toContainText(INVOICE_TOTAL);
  await expect(page.getByTestId('kpi-purchase-invoices')).toContainText('1');
  await expect(page.getByTestId('kpi-suppliers')).toContainText('1');
});

test('Finanzas opens aging, cash flow and gross profit', { tag: ['@HU-REP-04'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  await page.getByRole('navigation', { name: 'Áreas de Reportes' }).getByRole('link', { name: 'Finanzas' }).click();

  await expect(heading(page, 'Antigüedad de saldos')).toBeVisible();
  await tab(page, 'Flujo de caja').click();
  await expect(heading(page, 'Flujo de caja')).toBeVisible();
  await tab(page, 'Utilidad bruta').click();
  await expect(heading(page, 'Utilidad bruta')).toBeVisible();
  await expect(page.getByTestId('report-forbidden')).toHaveCount(0);
});

test('aging switches between receivables and payables and has no date picker', { tag: ['@HU-REP-04'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports/finance/aging');

  await expect(page.locator('rs-date-range-picker')).toHaveCount(0);
  // receivables start selected; a fresh company has none, so the empty state may stand in for the table
  await expect(page.locator('#report-side')).toContainText('Por cobrar (clientes)');
  await expect(page.getByRole('columnheader', { name: 'Cliente' }).or(page.getByRole('heading', { name: 'No hay saldos pendientes' }))).toBeVisible();

  await page.locator('#report-side').click();
  await page.getByRole('option', { name: 'Por pagar (proveedores)' }).click();
  await expect(page.getByRole('columnheader', { name: 'Proveedor' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: supplierName });
  // Bs 1.234,50 less the Bs 100 paid, an invoice from January: more than 90 days old
  await expect(row).toContainText(LEFT);
  // the KPI sums every supplier's balance, so it only has to be shown, not equal to this one row
  await expect(page.getByTestId('kpi-payables-total')).toContainText('Bs');
  await expect(page.locator('rs-date-range-picker')).toHaveCount(0);

  await page.locator('#report-side').click();
  await page.getByRole('option', { name: 'Por cobrar (clientes)' }).click();
  await expect(page.locator('#report-side')).toContainText('Por cobrar (clientes)');
  await expect(page.getByRole('columnheader', { name: 'Proveedor' })).toHaveCount(0);
});

test('cash flow with only outflows is negative and has one net row', { tag: ['@HU-REP-04'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/finance/cash-flow?${RANGE}`);

  await expect(heading(page, 'Flujo de caja')).toBeVisible();
  await expect(page.getByTestId('kpi-cash-inflows')).toContainText('Bs 0,00');
  await expect(page.getByTestId('kpi-cash-outflows')).toContainText(PAID);
  await expect(page.getByTestId('kpi-cash-net')).toContainText('Bs -100,00');
  await expect(page.locator('rs-line-chart')).toBeVisible();

  const table = page.getByRole('table');
  await expect(table.getByRole('row').filter({ hasText: 'Pagos a proveedores' })).toContainText(PAID);
  // the net row is in the body once, and the table has no second "Flujo neto" footer
  const net = table.getByRole('row').filter({ hasText: 'Flujo neto' });
  await expect(net).toHaveCount(1);
  await expect(net).toContainText('Bs -100,00');
});

test('gross profit asks for the costs permission instead of showing figures', { tag: ['@HU-REP-04'] }, async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.locator('#email').fill(LIMITED_EMAIL);
  await page.locator('#password').fill(LIMITED_PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/reports/finance/aging');
  await expect(heading(page, 'Antigüedad de saldos')).toBeVisible();
  // the tab is hidden without the permission...
  await expect(tab(page, 'Flujo de caja')).toBeVisible();
  await expect(tab(page, 'Utilidad bruta')).toHaveCount(0);

  // ...and a direct link gets the message, not figures
  await page.goto(`/reports/finance/gross-profit?${RANGE}`);
  const forbidden = page.getByTestId('report-forbidden');
  await expect(forbidden).toContainText('permiso para ver costos');
  await expect(page.getByTestId('kpi-gross-profit')).toHaveCount(0);
  await context.close();
});

test('the export menu offers Excel and PDF', { tag: ['@HU-REP-03', '@HU-REP-04'] }, async ({ page }) => {
  await login(page);
  await page.goto(`/reports/finance/cash-flow?${RANGE}`);

  await expect(page.getByTestId('kpi-cash-net')).toBeVisible();
  await page.getByRole('button', { name: 'Exportar' }).click();
  await expect(page.getByRole('menuitem', { name: 'Excel' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'PDF' })).toBeVisible();
});

test.afterAll(() => undefined);
void E2E_PREFIX;
