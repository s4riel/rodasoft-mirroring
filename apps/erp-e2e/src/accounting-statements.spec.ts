import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-19, 20, 21, 22 · the main flow of the financial statements with the demo administrator: posts a manual voucher (cash against sales), checks that the
 * Balance General says "Cuadrado" with the result of the year computed, opens the ledger of an account from it, checks that the Estado de Resultados net result
 * equals the result line of the balance sheet, downloads the PDF and the Excel, opens the equity and cash flow statements, and generates the Libro Diario
 * with the folio set to 5 so the history shows it. Needs the demo data of `pnpm db:seed` plus `pnpm accounting:provision`; the worker is not needed.
 *
 * Use the database of the E2E runs (`rodasoft_e2e`, see docs/testing.md): the test wipes every journal entry, sequence and legal book export of the demo
 * company before and after the run, because the totals must start from nothing.
 */

const RUN = Date.now().toString().slice(-6);
const GLOSS = `E2E estados financieros ${RUN}`;

const prisma = new PrismaClient();
let companyId = '';

async function wipe() {
  await prisma.legalBookExport.deleteMany({ where: { companyId } });
  await prisma.journalAttachment.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipe();
});

test.afterAll(async () => {
  await wipe();
  await prisma.$disconnect();
});

async function pickAccount(page: Page, line: number, accountCode: string) {
  const picker = page.getByRole('combobox', { name: `Cuenta de la línea ${line}` });
  await picker.click();
  await picker.fill(accountCode);
  await page.getByRole('option').filter({ hasText: accountCode }).first().click();
}

async function amount(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press('Tab');
}

test.setTimeout(180_000);

test(
  'post a voucher, see the Balance General balance, check the net result against the Estado de Resultados, download the files and generate the Libro Diario with folio 5',
  { tag: ['@HU-CON-19', '@HU-CON-20', '@HU-CON-21', '@HU-CON-22'] },
  async ({ page }) => {
    await login(page);

    // ── a manual voucher: Caja against Ventas de mercaderías ──
    await page.goto('/accounting/entries/new');
    await page.getByTestId('entry-gloss').fill(GLOSS);
    await pickAccount(page, 1, '1.1.1.01');
    await amount(page, 'Debe de la línea 1', '1.000,00');
    await pickAccount(page, 2, '4.1.1.01');
    await amount(page, 'Haber de la línea 2', '1.000,00');
    await expect(page.getByTestId('entry-difference')).toHaveText('0,00');
    await page.getByTestId('editor-post').click();
    await expect(page).toHaveURL(/\/accounting\/entries\/[0-9a-f-]{36}$/);

    // ── HU-CON-19 · the Balance General balances, with the result of the year computed ──
    await page.goto('/accounting/statements');
    await expect(page.getByTestId('balance-balanced')).toHaveText('Cuadrado');
    await expect(page.getByTestId('balance-total-assets')).toHaveText('1.000,00');
    await expect(page.getByTestId('balance-total-liabilities-equity')).toHaveText('1.000,00');
    await expect(page.getByTestId('balance-result-of-year')).toHaveText('1.000,00');

    // ── an account opens its ledger for the fiscal year up to the date ──
    await page.getByTestId('balance-account-1.1.1.01').click();
    await expect(page).toHaveURL(/\/accounting\/ledger\?account=/);
    await expect(page.getByTestId('ledger-account-line')).toContainText('1.1.1.01');
    await expect(page.getByTestId('ledger-closing')).toHaveText('1.000,00');
    await page.goBack();

    // ── the files of the Balance General ──
    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('balance-export-pdf').click(),
    ]);
    expect(pdf.suggestedFilename()).toMatch(/^balance-general-.*\.pdf$/);
    const [xlsx] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('balance-export-xlsx').click(),
    ]);
    expect(xlsx.suggestedFilename()).toMatch(/^balance-general-.*\.xlsx$/);

    // ── HU-CON-20 · the net result of the Estado de Resultados is the result line of the balance sheet ──
    await page.getByRole('tab', { name: 'Estado de Resultados' }).click();
    await expect(page.getByTestId('income-net-result')).toHaveText('1.000,00');
    await expect(page.getByTestId('income-net-sales')).toHaveText('1.000,00');

    // ── HU-CON-21 · equity changes and cash flow close ──
    await page.getByRole('tab', { name: 'Evolución del Patrimonio' }).click();
    await expect(page.getByTestId('equity-balanced')).toHaveText('Coincide con el Balance General');
    await page.getByRole('tab', { name: 'Flujo de Efectivo' }).click();
    await expect(page.getByTestId('cash-balanced')).toHaveText('Cuadrado');
    await expect(page.getByTestId('cash-end')).toHaveText('1.000,00');

    // ── HU-CON-22 · the Libro Diario with folio 5; the month is still open, so it is a draft that does not consume folios ──
    await page.goto('/accounting/legal-books');
    await expect(page.getByTestId('legal-draft')).toBeVisible();
    await page.getByTestId('legal-folio-JOURNAL').fill('5');
    const [book] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('legal-generate-JOURNAL').click(),
    ]);
    expect(book.suggestedFilename()).toMatch(/^libro-diario-.*\.pdf$/);
    await expect(page.getByTestId('legal-history-JOURNAL')).toContainText('folios 5 a');
    await expect(page.getByTestId('legal-history-JOURNAL')).toContainText('BORRADOR');
  },
);
