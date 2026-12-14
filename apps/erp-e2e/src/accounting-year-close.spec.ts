import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-23 · the year-end close with the demo administrator: last year (written by the test: twelve closed months and one posted expense of Bs 100, so a loss
 * and no IUE) shows an all-green checklist, the close previews two entries, the year closes, the opening of the next year downloads as a PDF and the year
 * reopens with a reason. Needs the demo data of `pnpm db:seed` plus `pnpm accounting:provision` (the fiscal year of today, which is the next year here); use the
 * E2E database (docs/testing.md). The test wipes the journal of the demo company before and after the run, and the `accounting.startDate` setting and last year
 * when it created them.
 */

const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const YEAR = Number(TODAY.slice(0, 4)) - 1;
const START_DATE_KEY = 'accounting.startDate';

let companyId = '';
let fiscalYearId = '';
/** Whether this run created last year itself, so it removes it again afterwards. */
let createdYear = false;
let startedBooks = false;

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
  if (!(await prisma.companySetting.findFirst({ where: { companyId, key: START_DATE_KEY }, select: { id: true } }))) {
    await prisma.companySetting.create({ data: { companyId, key: START_DATE_KEY, value: `${YEAR}-01-01` } });
    startedBooks = true;
  }
  let year = await prisma.fiscalYear.findFirst({ where: { companyId, year: YEAR } });
  if (!year) {
    year = await prisma.fiscalYear.create({ data: { companyId, year: YEAR, startDate: new Date(`${YEAR}-01-01T00:00:00Z`), endDate: new Date(`${YEAR}-12-31T00:00:00Z`) } });
    createdYear = true;
    for (let month = 1; month <= 12; month++) {
      const period = `${YEAR}-${String(month).padStart(2, '0')}`;
      const end = new Date(Date.UTC(YEAR, month, 0));
      await prisma.accountingPeriod.create({ data: { companyId, fiscalYearId: year.id, period, startDate: new Date(`${period}-01T00:00:00Z`), endDate: end } });
    }
  }
  fiscalYearId = year.id;
  await prisma.accountingPeriod.updateMany({ where: { companyId, fiscalYearId }, data: { status: 'CLOSED', closedAt: new Date() } });
  await prisma.fiscalYear.update({ where: { id: fiscalYearId }, data: { status: 'OPEN', closedAt: null, closedById: null, closeCycle: 0, reopenedAt: null, reopenedById: null, reopenReason: null } });

  const expense = await prisma.account.findFirstOrThrow({ where: { companyId, code: '5.2.2.01' } });
  const cash = await prisma.account.findFirstOrThrow({ where: { companyId, code: '1.1.1.01' } });
  await prisma.journalEntry.create({
    data: {
      companyId,
      fiscalYearId,
      type: 'EXPENSE',
      number: 1,
      date: new Date(`${YEAR}-03-10T00:00:00Z`),
      period: `${YEAR}-03`,
      gloss: 'Gasto E2E de la gestión',
      status: 'POSTED',
      total: '100.00',
      postedAt: new Date(),
      lines: {
        create: [
          { companyId, lineNo: 1, accountId: expense.id, debit: '100.00', credit: '0.00' },
          { companyId, lineNo: 2, accountId: cash.id, debit: '0.00', credit: '100.00' },
        ],
      },
    },
  });
});

test.afterAll(async () => {
  await wipeJournal();
  if (createdYear) {
    await prisma.accountingPeriod.deleteMany({ where: { companyId, fiscalYearId } });
    await prisma.fiscalYear.deleteMany({ where: { id: fiscalYearId } });
  } else {
    await prisma.accountingPeriod.updateMany({ where: { companyId, fiscalYearId }, data: { status: 'OPEN', closedAt: null, closedById: null } });
    await prisma.fiscalYear.updateMany({ where: { id: fiscalYearId }, data: { status: 'OPEN', closedAt: null, closedById: null, closeCycle: 0, reopenedAt: null, reopenedById: null, reopenReason: null } });
  }
  if (startedBooks) await prisma.companySetting.deleteMany({ where: { companyId, key: START_DATE_KEY } });
  await prisma.$disconnect();
});

test.setTimeout(120_000);

test('the checklist is green, the year closes with two entries, the opening downloads and the year reopens with a reason', async ({ page }) => {
  await login(page);
  await page.goto('/accounting/fiscal-years');
  await page.getByTestId(`year-close-${YEAR}`).click();
  await expect(page).toHaveURL(/\/accounting\/closings\/year\//);
  await expect(page.getByTestId('year-status')).toContainText('Abierta');

  // ── step 1: nothing blocks the close ──
  await expect(page.getByTestId('year-step-1')).toBeVisible();
  await expect(page.getByTestId('year-blocked')).toHaveCount(0);
  await page.getByTestId('year-next').click();

  // ── step 2: the loss and the two entries it will book ──
  await expect(page.getByTestId('year-result')).toContainText('100,00');
  await expect(page.getByTestId('year-preview-RESULTS')).toBeVisible();
  await expect(page.getByTestId('year-preview-TRANSFER')).toBeVisible();
  await page.getByTestId('year-next').click();

  // ── step 3: the confirmation ──
  await page.getByTestId('year-close').click();
  await page.getByTestId('year-close-confirm').click();
  await expect(page.getByTestId('year-closed')).toBeVisible();
  await expect(page.getByTestId('year-status')).toContainText('Cerrada');
  expect(await prisma.journalEntry.count({ where: { companyId, type: 'CLOSING', status: 'POSTED' } })).toBe(2);

  // ── the opening of the next year downloads ──
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('year-opening-pdf').click()]);
  expect(download.suggestedFilename()).toBe(`apertura-gestion-${YEAR + 1}.pdf`);

  // ── reopening needs a reason ──
  await page.getByTestId('year-reopen').click();
  await page.getByTestId('year-reopen-confirm').click();
  await expect(page.getByText('Escribe el motivo: entre 10 y 500 caracteres.')).toBeVisible();
  await page.getByTestId('year-reopen-reason').fill('Falta registrar un ajuste de la gestión');
  await page.getByTestId('year-reopen-confirm').click();
  await expect(page.getByTestId('year-status')).toContainText('Abierta');
  await expect(page.getByTestId('year-last-reopen')).toContainText('Falta registrar un ajuste de la gestión');
});
