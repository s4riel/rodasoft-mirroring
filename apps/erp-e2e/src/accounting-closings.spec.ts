import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-06 · the monthly close with the demo administrator: a draft left in a past month shows as a warning, the month closes, posting a voucher in it is refused,
 * the month reopens with a reason and the voucher posts. Needs the demo data of `pnpm db:seed` plus `pnpm accounting:provision` (the fiscal year of today).
 *
 * Use the database of the E2E runs (`rodasoft_e2e`, see docs/testing.md): the test wipes the journal of the demo company before and after the run and the
 * `accounting.startDate` setting, so the month before the current one is the first month of the books and needs no earlier month closed.
 */

const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
/** The month before the current one, which has ended. */
const TARGET = (() => {
  const [year, month] = TODAY.split('-').map(Number);
  if (month === 1)
    throw new Error(
      'The closings E2E needs a month before today inside the current fiscal year: run it after January',
    );
  return `${year}-${String(month - 1).padStart(2, '0')}`;
})();
const DAY = `${TARGET}-10`;
const GLOSS = `E2E cierre ${Date.now().toString().slice(-6)}`;

let companyId = '';
let draftId = '';

async function wipe() {
  await prisma.journalAttachment.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
  await prisma.companySetting.deleteMany({ where: { companyId, key: 'accounting.startDate' } });
  await prisma.accountingPeriod.updateMany({
    where: { companyId, period: TARGET },
    data: {
      status: 'OPEN',
      closedAt: null,
      closedById: null,
      reopenedAt: null,
      reopenedById: null,
      reopenReason: null,
    },
  });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipe();
  await prisma.companySetting.create({
    data: { companyId, key: 'accounting.startDate', value: `${TARGET}-01` },
  });
  const expense = await prisma.account.findFirstOrThrow({ where: { companyId, code: '5.2.2.01' } });
  const cash = await prisma.account.findFirstOrThrow({ where: { companyId, code: '1.1.1.01' } });
  const draft = await prisma.journalEntry.create({
    data: {
      companyId,
      type: 'EXPENSE',
      date: new Date(`${DAY}T00:00:00Z`),
      period: TARGET,
      gloss: GLOSS,
      status: 'DRAFT',
      total: '100.00',
      lines: {
        create: [
          { companyId, lineNo: 1, accountId: expense.id, debit: '100.00', credit: '0.00' },
          { companyId, lineNo: 2, accountId: cash.id, debit: '0.00', credit: '100.00' },
        ],
      },
    },
  });
  draftId = draft.id;
});

test.afterAll(async () => {
  await wipe();
  await prisma.$disconnect();
});

test.setTimeout(120_000);

test(
  'a draft warns, the month closes, a voucher is refused in it, and posts after the month reopens',
  { tag: ['@HU-CON-06'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/accounting/closings');
    await expect(page.getByRole('heading', { name: 'Cierres' }).first()).toBeVisible();

    // ── the checklist: the draft is only a warning, so the month can close ──
    await page.getByTestId(`closing-open-${TARGET}`).click();
    const detail = page.getByTestId('closing-detail');
    await expect(detail).toContainText('1 borrador');
    await expect(detail).toContainText('Bancos conciliados');
    await expect(page.getByTestId('closing-close')).toBeEnabled();

    // ── closing it asks for a confirmation ──
    await page.getByTestId('closing-close').click();
    await page.getByTestId('closing-close-confirm').click();
    await expect(page.getByTestId('closing-reopen')).toBeVisible();
    await expect(detail).toContainText('Cerrado por');

    // ── a voucher dated in the closed month is refused ──
    await page.goto(`/accounting/entries/${draftId}/edit`);
    await page.getByTestId('editor-post').click();
    await expect(page.getByTestId('entry-error')).toContainText('El período contable está cerrado');

    // ── reopening needs a reason ──
    await page.goto('/accounting/closings');
    await page.getByTestId(`closing-open-${TARGET}`).click();
    await page.getByTestId('closing-reopen').click();
    await page.getByTestId('reopen-confirm').click();
    await expect(page.getByText('Escribe el motivo: entre 10 y 500 caracteres.')).toBeVisible();
    await page.getByTestId('reopen-reason').fill('Falta contabilizar un comprobante del mes');
    await page.getByTestId('reopen-confirm').click();
    await expect(page.getByTestId('closing-close')).toBeVisible();
    await expect(page.getByTestId('closing-last-reopen')).toContainText(
      'Falta contabilizar un comprobante del mes',
    );

    // ── the voucher posts now ──
    await page.goto(`/accounting/entries/${draftId}/edit`);
    await page.getByTestId('editor-post').click();
    await expect(page).toHaveURL(new RegExp(`/accounting/entries/${draftId}$`));
    await expect(page.getByRole('heading', { name: /Egreso E-\d{4}-0001/ })).toBeVisible();
  },
);
