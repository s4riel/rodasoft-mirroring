import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanPurchasing, createSupplier, E2E_PREFIX, scope, type Scope } from './support/purchasing';

/**
 * HU-COM-05, 06, 18, 19, 20 · A purchase invoice "con crédito fiscal" is registered (13 % credit, due date, entry in the purchases VAT
 * book); a second one from a supplier with an observed NIT is registered without credit and shows the warning; both appear in the
 * list ("1 observada"); a partial payment is scheduled and then paid, which lowers the balance; the payables show the aging and the
 * statement of the supplier lists the invoices and the payments. Needs the demo data from `pnpm db:seed`. It creates its own data.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let s: Scope;

test.beforeAll(async () => {
  s = await scope(prisma, EMAIL);
  await cleanPurchasing(prisma, s.companyId);
  if (
    !(await prisma.paymentAccount.findFirst({
      where: { companyId: s.companyId, currency: 'BOB', status: 'ACTIVE' },
      select: { id: true },
    }))
  ) {
    await prisma.paymentAccount.create({
      data: {
        companyId: s.companyId,
        name: 'Cuenta E2E',
        bankName: 'Banco Unión',
        accountNumber: '10000011112222',
        currency: 'BOB',
      },
    });
  }
});

test.afterAll(async () => {
  await cleanPurchasing(prisma, s.companyId);
  await prisma.$disconnect();
});

async function register(
  page: import('@playwright/test').Page,
  supplierName: string,
  number: string,
  total: string,
) {
  await page.goto('/purchasing/invoices/new');
  await page.locator('#invoice-supplier').click();
  await page.getByRole('option', { name: new RegExp(supplierName) }).click();
  await page.getByTestId('invoice-number').fill(number);
  await page.getByTestId('invoice-authorization').fill('3004005001');
  await page.getByTestId('invoice-total').fill(total);
}

test(
  'invoices are registered, one with an observed NIT, and a supplier is paid in part',
  { tag: ['@HU-COM-05', '@HU-COM-06', '@HU-COM-18', '@HU-COM-19', '@HU-COM-20'] },
  async ({ page }) => {
    const good = await createSupplier(prisma, s, 'Con crédito');
    const observed = await createSupplier(prisma, s, 'NIT observado');
    // the simulated SIN observes NITs that start with 999; the demo supplier PR-003 already holds 9991234567
    await prisma.supplier.update({
      where: { id: observed.id },
      data: { nit: `999${String(Date.now()).slice(-7)}`, nitStatus: 'OBSERVED', nitVerifiedAt: null },
    });
    await login(page);

    // ── CO-19 · Bs 4.800 con crédito fiscal: Bs 624 of credit, due in 30 days ──
    await register(page, `${E2E_PREFIX} Con crédito`, 'E2E-F-1', '4800');
    await expect(page.getByTestId('invoice-credit')).toContainText('Bs 624,00');
    await page.getByTestId('invoice-register').click();
    await expect(page.getByTestId('invoice-status')).toContainText('Registrada');
    await expect(page.getByTestId('invoice-kpi-credit')).toContainText('Bs 624,00');
    await expect(page.getByTestId('invoice-book')).toContainText('Válida');
    const entry = await prisma.purchaseBookEntry.findFirstOrThrow({
      where: { companyId: s.companyId, invoiceNumber: 'E2E-F-1' },
    });
    expect(entry).toMatchObject({ source: 'PURCHASE_INVOICE', status: 'VALID' });
    expect(entry.vatCredit.toFixed(2)).toBe('624.00');

    // ── CO-20 · an observed NIT: warning, credit switch disabled, credit Bs 0,00 ──
    await register(page, `${E2E_PREFIX} NIT observado`, 'E2E-F-2', '1000');
    await expect(page.getByTestId('invoice-observed-note')).toBeVisible();
    await expect(page.getByTestId('invoice-credit')).toContainText('Bs 0,00');
    await page.getByTestId('invoice-register').click();
    await expect(page.getByTestId('invoice-status')).toContainText('Observada');
    await expect(page.getByTestId('invoice-observed-note')).toContainText('Bs 0,00');

    // ── CO-18 · the list says how many are observed ──
    await page.goto('/purchasing/invoices?q=E2E-F');
    await expect(page.getByText('2 facturas · 1 observada')).toBeVisible();

    // ── CO-22 · a partial payment is scheduled, then paid ──
    await page.goto('/purchasing/payables/payments/new');
    await page.locator('#payment-supplier').click();
    await page.getByRole('option', { name: new RegExp(`${E2E_PREFIX} Con crédito`) }).click();
    const invoice = await prisma.purchaseInvoice.findFirstOrThrow({
      where: { companyId: s.companyId, supplierId: good.id },
    });
    await page.getByTestId(`amount-${invoice.id}`).fill('1800.50');
    await page.locator('#payment-account').click();
    await page
      .getByRole('option', { name: /Cuenta/ })
      .first()
      .click();
    await page.getByTestId('payment-reference').fill('TRF-E2E');
    await page.getByTestId('payment-schedule').click();
    await expect(page.getByTestId('payment-status')).toContainText('Programado');
    // a scheduled payment lowers nothing
    expect(
      await prisma.supplierPaymentAllocation.count({
        where: { invoiceId: invoice.id, payment: { status: 'PAID' } },
      }),
    ).toBe(0);
    await page.getByTestId('payment-pay-now').click();
    await expect(page.getByTestId('payment-status')).toContainText('Pagado');

    // ── CO-21 · the payables show what is still owed: 4.800 − 1.800,50 ──
    await page.goto('/purchasing/payables?q=E2E-F-1');
    await expect(page.getByText('Bs 2.999,50').first()).toBeVisible();
    await expect(page.getByTestId('payables-aging')).toBeVisible();

    // ── CO-24 · the statement of the supplier ──
    await page.goto(`/purchasing/payables/suppliers/${good.id}`);
    await expect(page.getByTestId('statement-balance')).toContainText('Bs 2.999,50');
    await expect(page.getByText('Aplicado')).toBeVisible();
    await expect(page.getByText('E2E-F-1')).toBeVisible();
  },
);
