import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createSupplier, scope, type Scope } from './support/purchasing';

/**
 * HU-CON-35 · Contabilidad › Resumen. The accounting summary opens the section: cards with today's balances and the month (each one a link to
 * its screen), the "Impuestos pendientes" panel with the obligations still to file (the e2e company has filed none, so the oldest ones are
 * overdue and show in red as "venció el…") and the "Por hacer" list with what waits for someone. The test writes a registered purchase invoice
 * of Bs 1.234,50 with no payment, so the payables card shows exactly that. Needs the demo data from `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let s: Scope;

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await cleanPurchasing(prisma, s.companyId);
  const supplier = await createSupplier(prisma, s, 'Resumen contable');
  await prisma.purchaseInvoice.create({
    data: {
      companyId: s.companyId,
      supplierId: supplier.id,
      invoiceNumber: `E2E-${String(Date.now()).slice(-6)}`,
      date: new Date('2026-01-07T00:00:00Z'),
      currency: 'BOB',
      exchangeRate: '1',
      total: '1234.50',
      withVatCredit: false,
      vatCredit: '0',
      status: 'REGISTERED',
      dueDate: new Date('2026-01-07T00:00:00Z'),
      paymentTermDays: 0,
      createdById: s.userId,
    },
  });
});

test.afterAll(async () => {
  await cleanPurchasing(prisma, s.companyId);
  await prisma.$disconnect();
});

test('Resumen is the first page of Contabilidad and shows the cards', { tag: ['@HU-CON-35'] }, async ({ page }) => {
  await login(page);
  await page.goto('/accounting');

  await expect(page).toHaveURL(/\/accounting\/summary/);
  await expect(page.getByRole('heading', { name: 'Resumen contable', level: 2 })).toBeVisible();
  const board = page.getByTestId('summary-widgets');
  await expect(board).toBeVisible();
  for (const key of ['cash-and-banks', 'receivables-overdue', 'payables', 'month-result']) {
    await expect(page.getByTestId(`summary-${key}`)).toBeVisible();
  }
  await expect(page.getByTestId('summary-cash-and-banks')).toContainText('Caja y bancos');
  await expect(page.getByTestId('summary-cash-and-banks')).toContainText('Bs');
  await expect(page.getByTestId('summary-receivables-overdue')).toContainText('Cuentas por cobrar (vencido)');
  await expect(page.getByTestId('summary-month-result')).toContainText('Resultado del mes');
  // what is owed to suppliers: the demo balance plus the unpaid invoice of Bs 1.234,50 the test wrote
  const [{ owed }] = await prisma.$queryRaw<{ owed: string }[]>`
    SELECT COALESCE(SUM(i.total - COALESCE((SELECT SUM(a.amount) FROM supplier_payment_allocations a JOIN supplier_payments p ON p.id = a.payment_id
                                            WHERE a.invoice_id = i.id AND p.status = 'PAID'), 0)), 0)::text AS owed
    FROM purchase_invoices i WHERE i.company_id = ${s.companyId}::uuid AND i.status = 'REGISTERED' AND i.currency = 'BOB'`;
  const [whole, cents = '00'] = Number(owed).toFixed(2).split('.');
  const shown = `Bs ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`;
  await expect(page.getByTestId('summary-payables')).toContainText('Cuentas por pagar');
  await expect(page.getByTestId('summary-payables')).toContainText(shown);
  expect(Number(owed)).toBeGreaterThanOrEqual(1234.5);
});

test('a card opens the screen it summarizes', { tag: ['@HU-CON-35'] }, async ({ page }) => {
  await login(page);
  await page.goto('/accounting/summary');
  await page.getByTestId('summary-payables').click();
  await expect(page).toHaveURL(/\/purchasing\/payables/);
});

test('"Impuestos pendientes" lists the obligations and shows the overdue ones in red as "venció el…"', { tag: ['@HU-CON-35'] }, async ({ page }) => {
  await login(page);
  await page.goto('/accounting/summary');

  const panel = page.getByTestId('summary-upcoming-taxes');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Impuestos pendientes' })).toBeVisible();
  // no return of the e2e company is filed, so the oldest obligations of last year are the first ones and are overdue
  const overdue = panel.locator('.tax[data-status="OVERDUE"]').first();
  await expect(overdue).toBeVisible();
  await expect(overdue).toContainText('Vencido');
  await expect(overdue).toContainText(/Período \d{4}/);
  const due = overdue.locator('.due');
  await expect(due).toContainText(/^venció el /);
  // red = the danger status color of the design tokens, the same one the "N vencidos" pill uses
  const [color, danger] = await Promise.all([
    due.evaluate((node) => getComputedStyle(node).color),
    page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--status-danger)';
      document.body.appendChild(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    }),
  ]);
  expect(color).toBe(danger);
  await expect(panel).toContainText(/\d+ vencidos?/);
  await expect(panel.getByRole('link', { name: 'Ver impuestos' })).toHaveAttribute('href', '/accounting/taxes');
});

test('"Por hacer" lists what waits for someone, with the drafts counted from the database', { tag: ['@HU-CON-35'] }, async ({ page }) => {
  const drafts = await prisma.journalEntry.count({ where: { companyId: s.companyId, status: 'DRAFT' } });
  await login(page);
  await page.goto('/accounting/summary');

  const todo = page.getByRole('region', { name: 'Por hacer' });
  await expect(todo).toBeVisible();
  await expect(todo.getByRole('heading', { name: 'Por hacer' })).toBeVisible();
  await expect(todo).toContainText('Eventos en espera');
  await expect(todo).toContainText('Cierre del mes');
  const draftsRow = todo.getByRole('listitem').filter({ hasText: 'Borradores por revisar' });
  await expect(draftsRow).toContainText(String(drafts));
  // an item links to the screen that resolves it
  await expect(todo.getByRole('link', { name: /Borradores por revisar/ })).toHaveAttribute('href', '/accounting/entries');
});
