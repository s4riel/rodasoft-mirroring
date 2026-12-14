import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-16 / 17 / 04 · a bank account with a deposit in the books, the statement imported from a CSV file, the suggestion accepted, the month reconciled and
 * closed, and the month close checklist showing "Bancos conciliados". The deposit's book line is written straight into the database (the worker that books
 * bank movements is not part of this run). Needs the demo data of `pnpm db:seed` plus `pnpm accounting:provision`; use the E2E database (docs/testing.md).
 */

const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const PERIOD = TODAY.slice(0, 7);
const NAME = `E2E Banco ${Date.now().toString().slice(-6)}`;
const [YEAR, MONTH, DAY] = TODAY.split('-');

let companyId = '';
let accountId = '';

async function wipe() {
  await prisma.bankMatch.deleteMany({ where: { companyId } });
  await prisma.bankReconciliation.deleteMany({ where: { companyId } });
  await prisma.bankMovement.updateMany({
    where: { companyId },
    data: { statementLineId: null, parentMovementId: null },
  });
  await prisma.bankStatementLine.deleteMany({ where: { companyId } });
  await prisma.bankStatement.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
  await prisma.paymentAccount.deleteMany({ where: { companyId, name: { startsWith: 'E2E Banco' } } });
  await prisma.companySetting.deleteMany({ where: { companyId, key: 'accounting.startDate' } });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipe();
  await prisma.companySetting.create({
    data: { companyId, key: 'accounting.startDate', value: `${PERIOD}-01` },
  });
  const account = await prisma.paymentAccount.create({
    data: { companyId, name: NAME, bankName: 'Banco Unión', accountNumber: '10000123', currency: 'BOB' },
  });
  accountId = account.id;
  const cash = await prisma.account.findFirstOrThrow({ where: { companyId, code: '1.1.1.01' } });
  const sales = await prisma.account.findFirstOrThrow({ where: { companyId, code: '5.2.2.01' } });
  const year = await prisma.fiscalYear.findFirstOrThrow({
    where: { companyId },
    orderBy: { startDate: 'desc' },
  });
  await prisma.journalEntry.create({
    data: {
      companyId,
      fiscalYearId: year.id,
      type: 'EXPENSE',
      number: 1,
      date: new Date(`${TODAY}T00:00:00Z`),
      period: PERIOD,
      gloss: 'Depósito E2E',
      status: 'POSTED',
      total: '300.00',
      postedAt: new Date(),
      lines: {
        create: [
          {
            companyId,
            lineNo: 1,
            accountId: cash.id,
            debit: '300.00',
            credit: '0.00',
            bankAccountId: accountId,
          },
          { companyId, lineNo: 2, accountId: sales.id, debit: '0.00', credit: '300.00' },
        ],
      },
    },
  });
});

test.afterAll(async () => {
  await wipe();
  await prisma.$disconnect();
});

test.setTimeout(180_000);

test(
  'imports a statement, reconciles the month and the close checklist shows the banks as reconciled',
  { tag: ['@HU-CON-16', '@HU-CON-17', '@HU-CON-04'] },
  async ({ page }) => {
    const file = join(mkdtempSync(join(tmpdir(), 'rs-e2e-')), 'extracto.csv');
    writeFileSync(
      file,
      `Fecha;Detalle;Ref;Monto\n${DAY}/${MONTH}/${YEAR};Depósito;D1;300,00\n${DAY}/${MONTH}/${YEAR};Comisión;C1;-5,00\n`,
      'utf8',
    );

    await login(page);
    await page.goto('/accounting/banks');
    await expect(page.getByTestId(`bank-card-${accountId}`)).toContainText(NAME);

    // ── import the statement ──
    await page.getByTestId('banks-import').click();
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.getByRole('combobox', { name: 'Cuenta bancaria' }).click();
    await page.getByRole('option', { name: new RegExp(NAME) }).click();
    await page.getByTestId('import-review').click();
    await expect(page.getByTestId('import-periods')).toBeVisible();
    const opening = page.getByLabel('Saldo inicial del extracto');
    await opening.fill('0,00');
    await opening.blur();
    const closing = page.getByLabel('Saldo final del extracto');
    await closing.fill('295,00');
    await closing.blur();
    await expect(page.getByTestId('import-balanced')).toBeVisible();
    await page.getByTestId('import-commit').click();
    await expect(page).toHaveURL(/bank-statements/);

    // ── reconcile ──
    await page.goto(`/accounting/banks/${accountId}/reconciliation/${PERIOD}`);
    await expect(page.getByTestId('recon-not-started')).toBeVisible();
    await page.getByTestId('recon-start').click();
    await expect(page.getByTestId('recon-suggestions')).toContainText('1 sugerencia');
    await page.getByTestId('recon-accept-all').click();
    await expect(page.getByTestId('recon-suggestions')).toHaveCount(0);
    await expect(page.getByTestId('recon-close')).toBeEnabled();
    await page.getByTestId('recon-close').click();
    await page.getByTestId('recon-close-confirm').click();
    await expect(page.getByTestId('recon-status')).toContainText('Conciliado');

    // ── the month close checklist ──
    await page.goto('/accounting/closings');
    await page.getByTestId(`closing-open-${PERIOD}`).click();
    await expect(page.getByTestId('closing-detail')).toContainText('Bancos conciliados');
  },
);
