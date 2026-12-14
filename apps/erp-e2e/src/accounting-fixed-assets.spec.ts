import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-29 / 30 · two computers bought two months ago are registered, last month is depreciated, one computer is sold at a gain this month (a month in progress
 * cannot be depreciated yet), the card shows the accumulated depreciation and the book value, and the month close checklist shows "Depreciación del mes". The entries are
 * booked by the worker: start it next to the API (`pnpm nx serve worker`) before running this test. Needs the demo data of `pnpm db:seed` plus
 * `pnpm accounting:provision`; use the E2E database (docs/testing.md).
 */

const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const PERIOD = TODAY.slice(0, 7);
const [YEAR, MONTH] = PERIOD.split('-').map(Number);
const monthsBack = (back: number): string => {
  const index = YEAR * 12 + (MONTH - 1) - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};
const LAST_PERIOD = monthsBack(1);
const BOUGHT_PERIOD = monthsBack(2);
const BOUGHT_ON = `${BOUGHT_PERIOD}-15`;
const KEPT = `E2E Laptop ${Date.now().toString().slice(-6)}`;
const SOLD = `E2E Impresora ${Date.now().toString().slice(-6)}`;

let companyId = '';

async function wipe() {
  await prisma.depreciationRunLine.deleteMany({ where: { companyId } });
  await prisma.depreciationRun.deleteMany({ where: { companyId } });
  await prisma.pendingPosting.deleteMany({ where: { companyId } });
  await prisma.journalEntry.updateMany({ where: { companyId }, data: { reversalOfId: null } });
  await prisma.journalLine.deleteMany({ where: { companyId } });
  await prisma.journalEntry.deleteMany({ where: { companyId } });
  await prisma.journalSequence.deleteMany({ where: { companyId } });
  await prisma.fixedAsset.deleteMany({ where: { companyId, name: { startsWith: 'E2E ' } } });
  await prisma.companySetting.deleteMany({ where: { companyId, key: 'accounting.startDate' } });
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await wipe();
  await prisma.companySetting.create({
    data: { companyId, key: 'accounting.startDate', value: `${BOUGHT_PERIOD}-01` },
  });
});

test.afterAll(async () => {
  await wipe();
  await prisma.$disconnect();
});

test.setTimeout(240_000);

async function registerAsset(page: Page, name: string, value: string) {
  await page.getByTestId('assets-new').click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo activo fijo' });
  await dialog.getByTestId('asset-name').fill(name);
  await dialog.getByRole('combobox', { name: 'Categoría' }).click();
  await page
    .getByRole('listbox', { name: 'Categoría' })
    .getByRole('option', { name: 'Equipos de computación' })
    .click();
  await dialog.getByRole('combobox', { name: 'Sucursal' }).click();
  await page.getByRole('listbox', { name: 'Sucursal' }).getByRole('option', { name: 'Huayna Kapac' }).click();
  await dialog.getByRole('combobox', { name: 'Cómo se adquirió' }).click();
  await page
    .getByRole('listbox', { name: 'Cómo se adquirió' })
    .getByRole('option', { name: 'Otra contrapartida' })
    .click();
  await dialog.getByRole('combobox', { name: 'Cuenta contra la que se registra' }).click();
  await dialog.getByRole('combobox', { name: 'Cuenta contra la que se registra' }).fill('1.1.1.01');
  await page
    .getByRole('option', { name: /1.1.1.01/ })
    .first()
    .click();
  await page.getByTestId('asset-responsible-name').fill('Ana Pérez');
  await page.getByTestId('asset-date').fill(BOUGHT_ON);
  const amount = page.getByLabel('Valor de adquisición', { exact: true });
  await amount.fill(value);
  await amount.blur();
  await page.getByTestId('asset-save').click();
  await expect(page).toHaveURL(/\/accounting\/assets\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('asset-status')).toContainText('Activo');
}

test(
  'registers two assets, depreciates last month, sells one at a gain and the close checklist shows it',
  { tag: ['@HU-CON-29', '@HU-CON-30'] },
  async ({ page }) => {
    await login(page);

    // ── the register ──
    await page.goto('/accounting/assets');
    await registerAsset(page, KEPT, '4800,00');
    const keptUrl = page.url();
    await page.goto('/accounting/assets');
    await registerAsset(page, SOLD, '1200,00');
    const soldUrl = page.url();

    // ── last month: 4.800 × 25 % ÷ 12 = 100 and 1.200 × 25 % ÷ 12 = 25 ──
    await page.goto('/accounting/assets/depreciation');
    await page.getByTestId('depreciation-period').fill(LAST_PERIOD);
    await expect(page.getByTestId('depreciation-total')).toContainText('Bs 125,00');
    await page.getByTestId('depreciation-post').click();
    await page.getByTestId('depreciation-confirm').click();
    await expect(page.getByTestId(`run-entry-${LAST_PERIOD}`))
      .toBeVisible({ timeout: 60_000 })
      .catch(async () => {
        await expect(async () => {
          await page.reload();
          await expect(page.getByTestId(`run-entry-${LAST_PERIOD}`)).toBeVisible({ timeout: 3_000 });
        }).toPass({ timeout: 90_000 });
      });

    // ── this month: the printer is sold at a gain, after the depreciation up to last month ──
    await page.goto(soldUrl);
    await page.getByTestId('asset-dispose').click();
    await page.getByRole('combobox', { name: 'Qué ocurre' }).click();
    await page.getByRole('option', { name: 'Venta' }).click();
    const price = page.getByLabel('Precio de venta', { exact: true });
    await price.fill('1500,00');
    await price.blur();
    await page.getByRole('combobox', { name: 'Cuenta que recibe el cobro' }).click();
    await page.getByRole('combobox', { name: 'Cuenta que recibe el cobro' }).fill('1.1.1.01');
    await page
      .getByRole('option', { name: /1.1.1.01/ })
      .first()
      .click();
    await page.getByTestId('dispose-reason').fill('Se vendió la impresora a un tercero');
    await page.getByTestId('dispose-confirm').click();
    await expect(page.getByTestId('asset-status')).toContainText('Vendido');
    // 1.500 + 25 accumulated − 1.200 cost
    await expect(page.getByTestId('asset-disposal')).toContainText('Resultado Bs 325,00');

    // ── the card of the laptop ──
    await page.goto(keptUrl);
    await expect(page.getByTestId('asset-accumulated')).toContainText('Bs 100,00');
    await expect(page.getByTestId('asset-book-value')).toContainText('Bs 4.700,00');

    // ── the month close checklist ──
    await page.goto('/accounting/closings');
    await page.getByTestId(`closing-open-${PERIOD}`).click();
    await expect(page.getByTestId('closing-detail')).toContainText('Depreciación del mes');
  },
);
