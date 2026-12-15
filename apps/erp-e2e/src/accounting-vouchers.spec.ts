import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { formatEntryNumber, type EntryType } from '@rodasoft/domain';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-02, 10, 11, 12, 13 · the main flow of the vouchers with the demo administrator: posts the opening entry, records a manual Egreso and reverses it, makes a cash
 * sale at the point of sale and finds its automatic entry in the Libro diario with the link back to the sale. Needs the demo data of `pnpm db:seed` plus
 * `pnpm accounting:provision`, and the worker running (the automatic entry is written by it, from the outbox).
 *
 * Use the database of the E2E runs (`rodasoft_e2e`, see docs/testing.md): the test wipes every journal entry, sequence, attachment and waiting item of the demo
 * company before and after the run, and the `accounting.startDate` setting, because the opening entry is one per company and gap-free numbers must start at 1.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const BRANCH = 'Huayna Kapac';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const RUN = Date.now().toString().slice(-6);
const GLOSS = `E2E pago de alquiler ${RUN}`;

const prisma = new PrismaClient();
let companyId = '';
let code = '';

async function wipeJournal() {
  await prisma.journalAttachment.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
  await prisma.companySetting.deleteMany({ where: { companyId, key: 'accounting.startDate' } });
}

async function closeShifts() {
  const user = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } });
  if (!user) return;
  await prisma.posCheckout.deleteMany({ where: { cashierId: user.id, status: { in: ['OPEN', 'PAYING'] } } });
  await prisma.cashShift.updateMany({
    where: { openedById: user.id, status: 'OPEN' },
    data: { status: 'CLOSED', closedAt: new Date() },
  });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipeJournal();
  await closeShifts();
  const register = await prisma.cashRegister.findFirstOrThrow({
    where: { status: 'ACTIVE', branch: { name: BRANCH } },
    orderBy: { name: 'asc' },
    select: { warehouseId: true },
  });
  const levels = await prisma.stockLevel.findMany({
    where: {
      warehouseId: register.warehouseId,
      product: { status: 'ACTIVE', manufacturerCode: { startsWith: '6205' } },
    },
    select: { quantity: true, reserved: true, product: { select: { manufacturerCode: true } } },
    orderBy: { product: { manufacturerCode: 'asc' } },
  });
  const level = levels.find((l) => l.quantity - l.reserved >= 4);
  if (!level) throw new Error('The seed has no 6205 bearing with at least 4 units in the register warehouse');
  code = level.product.manufacturerCode;
});

test.afterAll(async () => {
  await wipeJournal();
  await closeShifts();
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
  'post the opening entry, record and reverse an Egreso, and see a cash sale post itself in the Libro diario',
  { tag: ['@HU-CON-02', '@HU-CON-10', '@HU-CON-11', '@HU-CON-12', '@HU-CON-13'] },
  async ({ page, context }) => {
    await context.addInitScript(() => {
      window.print = () => undefined;
    });
    await login(page);

    // ── HU-CON-13 · the opening entry: Caja against Capital social, then posted ──
    await page.goto('/accounting/opening');
    await expect(page.getByRole('heading', { name: 'Asiento de apertura' }).first()).toBeVisible();
    await page.getByTestId('opening-date').fill(TODAY);
    await pickAccount(page, 1, '1.1.1.01');
    await amount(page, 'Debe de la línea 1', '1000,00');
    await pickAccount(page, 2, '3.1.1.01');
    await amount(page, 'Haber de la línea 2', '1000,00');
    await expect(page.getByTestId('entry-difference')).toHaveText('0,00');
    await page.getByTestId('opening-post').click();
    await page.getByTestId('opening-post-confirm').click();
    const posted = page.getByTestId('opening-posted');
    await expect(posted).toBeVisible();
    await expect(posted).toContainText(/A-\d{4}-0001/);

    // ── HU-CON-10, 11 · a manual Egreso: the numbers appear only when it is posted ──
    await page.goto('/accounting/entries/new');
    await page.getByTestId('entry-gloss').fill(GLOSS);
    await pickAccount(page, 1, '5.2.2.01');
    await amount(page, 'Debe de la línea 1', '150,00');
    await pickAccount(page, 2, '1.1.1.01');
    await amount(page, 'Haber de la línea 2', '100,00');
    await expect(page.getByTestId('entry-difference')).toHaveText('50,00');
    // a quick "=" balances the line against the other side
    await page.getByLabel('Haber de la línea 2', { exact: true }).press('=');
    await expect(page.getByTestId('entry-difference')).toHaveText('0,00');
    await page.getByTestId('editor-post').click();
    await expect(page).toHaveURL(/\/accounting\/entries\/[0-9a-f-]{36}$/);
    const original = page.url();
    await expect(page.getByRole('heading', { name: /Egreso E-\d{4}-0001/ })).toBeVisible();
    await expect(page.getByText('5.2.2.01 · Alquileres')).toBeVisible();

    // ── reversing it needs a reason and leaves a mirror entry ──
    await page.getByTestId('detail-reverse').click();
    await page.getByTestId('reverse-confirm').click();
    await expect(page.getByTestId('reverse-confirm')).toBeVisible();
    await page.getByTestId('reverse-reason').fill('Pagado dos veces por error');
    await page.getByTestId('reverse-confirm').click();
    await expect(page.getByTestId('detail-reversal-of')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Egreso E-\d{4}-0002/ })).toBeVisible();
    await page.goto(original);
    await expect(page.getByTestId('detail-reversed-by')).toBeVisible();

    // ── HU-CON-02 · a cash sale at the point of sale posts its own entry ──
    await page.goto('/sales/cash-register/open');
    await page.locator('#cash-register').click();
    await page.locator('li[role="option"]').filter({ hasText: BRANCH }).first().click();
    await page.locator('#cash-float').fill('500,00');
    await page.getByRole('button', { name: 'Abrir caja' }).click();
    await expect(page).toHaveURL(/\/sales\/pos$/);
    await page.keyboard.press('F2');
    const search = page.getByRole('searchbox', { name: 'Buscar producto' });
    await search.fill(code);
    await expect(page.locator('rs-pos-result-row').first()).toContainText(code);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/checkout/items') && r.request().method() === 'POST'),
      search.press('Enter'),
    ]);
    await expect(
      page.getByRole('complementary', { name: 'Venta actual' }).locator('rs-pos-cart-line'),
    ).toHaveCount(1);
    await page.keyboard.press('F9');
    const payment = page.getByRole('dialog', { name: 'Cobrar venta' });
    await expect(payment).toBeVisible();
    await payment.locator('.quick rs-filter-chip button').nth(1).click();
    await expect(payment.getByTestId('pay-confirm')).toBeEnabled();
    await page.keyboard.press('Enter');
    const done = page.getByRole('dialog', { name: 'Venta completada' });
    await expect(done).toBeVisible();
    const saleNumber =
      (await done.getByTestId('sale-subtitle').textContent())?.match(/V-(?:[A-Z0-9]+-)?\d{6}/)?.[0] ?? '';
    expect(saleNumber).not.toBe('');

    // the worker writes the entry from the outbox, a few seconds later
    const sale = await prisma.sale.findFirstOrThrow({
      where: { companyId, number: saleNumber },
      select: { id: true },
    });
    await expect
      .poll(
        async () =>
          (
            await prisma.journalEntry.findFirst({
              where: { companyId, sourceType: 'SALE', sourceId: sale.id },
            })
          )?.number ?? null,
        { timeout: 60_000, intervals: [1_000] },
      )
      .not.toBeNull();
    const automatic = await prisma.journalEntry.findFirstOrThrow({
      where: { companyId, sourceType: 'SALE', sourceId: sale.id },
    });

    // the Libro diario lists it as automatic, and its detail links back to the sale
    await page.goto('/accounting/entries');
    await expect(page.getByTestId('journal-debit')).toBeVisible();
    const shown = formatEntryNumber(
      automatic.type as EntryType,
      automatic.date.getUTCFullYear(),
      automatic.number ?? 0,
    );
    await expect(page.getByRole('row').filter({ hasText: `Venta ${saleNumber}` })).toContainText(
      'Automático',
    );
    await page.getByTestId(`entry-link-${shown}`).click();
    await expect(page.getByTestId('detail-origin')).toContainText('Automático');
    const source = page.getByTestId('detail-source');
    await expect(source).toContainText(saleNumber);
    await source.click();
    await expect(page).toHaveURL(new RegExp(`/sales/history/${sale.id}`));

    // nothing is waiting: every document found its accounts
    await page.goto('/accounting/pending');
    await expect(page.getByText('No hay documentos en espera')).toBeVisible();
  },
);
