import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';
import { cleanPurchasing, createSupplier, E2E_PREFIX, scope, type Scope } from './support/purchasing';

/**
 * HU-CON-24, 25, 27 · Last month's VAT period is closed (written by the test: 1.300 of fiscal debit, 260 of credit), its F-200 is filed with an
 * order number, then paid from a bank account, and the calendar shows it as paid. A purchase without invoice (a receipt for services, Bs 1.000) is
 * registered, paid with its withholding (IUE 12,5 % + IT 3 % = Bs 155) and its voucher is downloaded; the month's report lists it. The entries
 * are booked by the worker: start it next to the API (`pnpm nx serve worker`). Needs the demo data of `pnpm db:seed` plus
 * `pnpm accounting:provision`; use the E2E database (docs/testing.md). Without an opening entry the test sets `accounting.startDate` itself
 * (and removes it afterwards), so the worker books the entries.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const [YEAR, MONTH] = TODAY.slice(0, 7).split('-').map(Number);
const monthsBack = (back: number): string => {
  const index = YEAR * 12 + (MONTH - 1) - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};
const LAST = monthsBack(1);
const BEFORE = monthsBack(2);

const START_DATE_KEY = 'accounting.startDate';

let companyId = '';
let s: Scope;
/** Whether this run set `accounting.startDate` itself, so it removes it again afterwards. */
let startedBooks = false;

async function wipe() {
  await prisma.withholding.deleteMany({ where: { companyId } });
  await prisma.taxReminder.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId, sourceType: 'TAX_RETURN' }, data: { reversalOfId: null } });
  const entries = await prisma.journalEntry.findMany({ where: { companyId, sourceType: 'TAX_RETURN' }, select: { id: true } });
  await prisma.journalLine.deleteMany({ where: { companyId, entryId: { in: entries.map((entry) => entry.id) } } });
  await prisma.journalEntry.deleteMany({ where: { companyId, id: { in: entries.map((entry) => entry.id) } } });
  await prisma.taxReturn.deleteMany({ where: { companyId } });
  await prisma.vatPeriod.deleteMany({ where: { companyId, period: { in: [LAST, BEFORE] } } });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  s = await scope(prisma, EMAIL);
  await wipe();
  await cleanPurchasing(prisma, companyId);
  if (!(await prisma.paymentAccount.findFirst({ where: { companyId, currency: 'BOB', status: 'ACTIVE' }, select: { id: true } }))) {
    await prisma.paymentAccount.create({ data: { companyId, name: 'Cuenta E2E', bankName: 'Banco Unión', accountNumber: '10000011112222', currency: 'BOB' } });
  }
  // the worker books nothing until the books start (`OPENING_NOT_POSTED`): start them before the months under test when no opening entry did
  if (!(await prisma.companySetting.findFirst({ where: { companyId, key: START_DATE_KEY }, select: { id: true } }))) {
    await prisma.companySetting.create({ data: { companyId, key: START_DATE_KEY, value: `${BEFORE}-01` } });
    startedBooks = true;
  }
  // a closed month with a known VAT: 1.300 − 260 = Bs 1.040 to pay
  await prisma.vatPeriod.create({ data: { companyId, period: LAST, status: 'CLOSED', closedAt: new Date(), salesTotal: '10000.00', fiscalDebit: '1300.00', purchasesTotal: '2000.00', vatCredit: '260.00' } });
});

test.afterAll(async () => {
  await wipe();
  await cleanPurchasing(prisma, companyId);
  if (startedBooks) await prisma.companySetting.deleteMany({ where: { companyId, key: START_DATE_KEY } });
  await prisma.$disconnect();
});

test.setTimeout(240_000);

test('files and pays the F-200 of last month and the calendar shows it as paid', async ({ page }) => {
  await login(page);
  await page.goto(`/accounting/taxes/F200/${LAST}`);
  await expect(page.getByTestId('figure-toPay')).toContainText('Bs 1.040,00');

  // ── file it with the order number the SIN gave ──
  await page.getByTestId('tax-file').click();
  await page.getByTestId('tax-order-number').fill('8800123');
  await page.getByTestId('tax-file-confirm').click();
  await expect(page.getByTestId('tax-status')).toContainText('Presentado');
  await expect(page.getByTestId('tax-order')).toContainText('8800123');
  // the settlement entry is booked by the worker
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId('tax-entries')).toContainText('Liquidación', { timeout: 3_000 });
  }).toPass({ timeout: 90_000 });

  // ── pay it from a bank account ──
  await page.getByTestId('tax-pay').click();
  await page.getByRole('combobox', { name: 'Cuenta de pago' }).click();
  await page.getByRole('option', { name: /Cuenta|Banco/ }).first().click();
  await page.getByTestId('tax-pay-confirm').click();
  await expect(page.getByTestId('tax-status')).toContainText('Pagado');
  await expect(page.getByTestId('tax-paid')).toContainText('Bs 1.040,00');

  // ── the calendar ──
  await page.goto('/accounting/taxes');
  const row = page.locator('tr', { hasText: 'F-200' }).filter({ hasText: monthLabel(LAST) }).first();
  await expect(row).toContainText('Pagado');
});

test('a purchase without invoice is paid with its withholding and the voucher is downloaded', async ({ page }) => {
  const supplier = await createSupplier(prisma, s, 'Sin factura');
  await login(page);

  // ── the receipt: no authorization, no credit ──
  await page.goto('/purchasing/invoices/new');
  await page.locator('#invoice-supplier').click();
  await page.getByRole('option', { name: new RegExp(`${E2E_PREFIX} Sin factura`) }).click();
  await page.getByRole('radio', { name: 'Sin factura (recibo)' }).click();
  await expect(page.getByTestId('invoice-authorization')).toHaveCount(0);
  await page.locator('#invoice-withholding-kind').click();
  await page.getByRole('option', { name: 'Servicios' }).click();
  await page.getByTestId('invoice-number').fill('R-E2E-1');
  await page.getByTestId('invoice-total').fill('1000');
  await expect(page.getByTestId('invoice-credit')).toContainText('Bs 0,00');
  await page.getByTestId('invoice-register').click();
  await expect(page.getByTestId('invoice-status')).toContainText('Registrada');

  // ── the payment shows the withholding before it is made ──
  const invoice = await prisma.purchaseInvoice.findFirstOrThrow({ where: { companyId, supplierId: supplier.id } });
  await page.goto('/purchasing/payables/payments/new');
  await page.locator('#payment-supplier').click();
  await page.getByRole('option', { name: new RegExp(`${E2E_PREFIX} Sin factura`) }).click();
  await page.getByTestId(`amount-${invoice.id}`).fill('1000');
  await expect(page.getByTestId('payment-withheld')).toContainText('Bs 155,00');
  await expect(page.getByTestId('payment-bank')).toContainText('Bs 845,00');
  await page.locator('#payment-account').click();
  await page.getByRole('option', { name: /Cuenta|Banco/ }).first().click();
  await page.getByTestId('payment-pay').click();
  await expect(page.getByTestId('payment-status')).toContainText('Pagado');
  await expect(page.getByTestId('payment-withholdings')).toContainText('RT-');
  await expect(page.getByTestId('payment-bank-total')).toContainText('Bs 845,00');

  // ── the voucher (PDF) ──
  const voucher = await prisma.withholding.findFirstOrThrow({ where: { companyId, invoiceId: invoice.id } });
  const download = page.waitForEvent('download');
  await page.getByTestId(`voucher-${voucher.id}`).click();
  expect((await download).suggestedFilename()).toMatch(/^comprobante-RT-\d+\.pdf$/);

  // ── the month's report ──
  await page.goto('/accounting/taxes');
  await page.getByRole('tab', { name: 'Retenciones' }).click();
  await expect(page.getByTestId('withholdings-total')).toContainText('155,00');
  await expect(page.getByTestId(`withholding-voucher-${voucher.number}`)).toBeVisible();
});

function monthLabel(period: string): string {
  const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const [year, month] = period.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
}
