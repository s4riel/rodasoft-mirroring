import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-05, 18 · the main flow of the ledger with the demo administrator: posts a manual Egreso, checks that Sumas y saldos balances, opens the ledger of the
 * account from the trial balance, checks its running balance, opens the voucher in the drawer and downloads the Excel. Needs the demo data of `pnpm db:seed` plus
 * `pnpm accounting:provision`; the worker is not needed (the voucher is manual).
 *
 * Use the database of the E2E runs (`rodasoft_e2e`, see docs/testing.md): the test wipes every journal entry, sequence and attachment of the demo company
 * before and after the run, because the numbers are gap-free and the totals must start from nothing.
 */

const RUN = Date.now().toString().slice(-6);
const GLOSS = `E2E libro mayor ${RUN}`;

const prisma = new PrismaClient();
let companyId = '';

async function wipeJournal() {
  await prisma.journalAttachment.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipeJournal();
});

test.afterAll(async () => {
  await wipeJournal();
  await prisma.$disconnect();
});

/** Picks an account in the grid's picker: types its code and chooses the first match. */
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

test.setTimeout(120_000);

test(
  'post a voucher, see Sumas y saldos balance, open the ledger from it, open the voucher in the drawer and download the Excel',
  { tag: ['@HU-CON-05', '@HU-CON-18'] },
  async ({ page }) => {
    await login(page);

    // ── a manual Egreso: Alquileres against Caja ──
    await page.goto('/accounting/entries/new');
    await page.getByTestId('entry-gloss').fill(GLOSS);
    await pickAccount(page, 1, '5.2.2.01');
    await amount(page, 'Debe de la línea 1', '150,00');
    await pickAccount(page, 2, '1.1.1.01');
    await amount(page, 'Haber de la línea 2', '150,00');
    await expect(page.getByTestId('entry-difference')).toHaveText('0,00');
    await page.getByTestId('editor-post').click();
    await expect(page).toHaveURL(/\/accounting\/entries\/[0-9a-f-]{36}$/);
    const number =
      (await page.getByRole('heading', { name: /Egreso E-\d{4}-0001/ }).textContent())?.match(
        /E-\d{4}-0001/,
      )?.[0] ?? '';
    expect(number).not.toBe('');

    // ── HU-CON-18 · Sumas y saldos balances ──
    await page.getByRole('link', { name: 'Sumas y saldos' }).click();
    await expect(page).toHaveURL(/\/accounting\/trial-balance$/);
    await expect(page.getByTestId('trial-total-debit')).toHaveText('150,00');
    await expect(page.getByTestId('trial-total-credit')).toHaveText('150,00');
    await expect(page.getByTestId('trial-balanced')).toHaveText('Cuadrado');

    // ── HU-CON-05 · click the account: the ledger opens on it with the range of the report ──
    await page.getByTestId('trial-account-5.2.2.01').click();
    await expect(page).toHaveURL(/\/accounting\/ledger\?account=/);
    await expect(page.getByTestId('ledger-account-line')).toContainText('5.2.2.01');
    await expect(page.getByTestId('ledger-opening')).toHaveText('0,00');
    await expect(page.getByTestId('ledger-debit')).toHaveText('150,00');
    // an expense account is debit-nature: the balance after the voucher is its debit
    await expect(page.getByTestId('ledger-closing')).toHaveText('150,00');
    const row = page.getByRole('row').filter({ hasText: GLOSS });
    await expect(row).toContainText('150,00');

    // ── the voucher opens in the drawer, with its origin and a way to the full page ──
    await page.getByTestId(`ledger-voucher-${number}`).click();
    const drawer = page.getByRole('dialog', { name: new RegExp(`Comprobante ${number}`) });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('drawer-origin')).toContainText('Manual');
    await expect(drawer).toContainText('1.1.1.01 · Caja');
    await expect(drawer.getByTestId('drawer-open-entry')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    // ── the legal file: Excel ──
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('ledger-export-xlsx').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^libro-mayor-.*\.xlsx$/);
  },
);
