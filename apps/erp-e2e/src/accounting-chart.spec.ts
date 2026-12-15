import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { demoCompanyId } from './support/crm';

/**
 * HU-CON-01, 07, 08, 09 · the main flow of the accounting foundations with the demo administrator: opens Contabilidad → Plan de cuentas,
 * searches "Caja", adds a sub-account under "Disponible", points "Caja por defecto" to it in Configuración, registers today's exchange rate and
 * creates the next fiscal year. Needs the demo data of `pnpm db:seed` (or `pnpm accounting:provision` on an older database).
 * Whatever it changes is put back before and after the run: the sub-account, the mapping, today's rate and the new year.
 */

const run = Date.now().toString().slice(-8);
const PREFIX = `E2E Cuenta ${run}`;
/** Level 4 has two digits; 90-99 stays clear of the seeded 01-0N. */
const CODE = `1.1.1.9${run.slice(-1)}`;
const ROLE = 'cash.default';
const ROLE_LABEL = 'Caja por defecto';

const prisma = new PrismaClient();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());

interface Snapshot {
  mappingAccountId: string | null;
  hadRate: boolean;
  rate: string | null;
  lastYear: number;
}
let before: Snapshot | null = null;
let companyId = '';

async function restore() {
  if (!companyId) return;
  await prisma.accountMapping.updateMany({
    where: { companyId, role: ROLE },
    data: { accountId: before?.mappingAccountId ?? null },
  });
  await prisma.account.deleteMany({
    where: { companyId, OR: [{ code: CODE }, { name: { startsWith: PREFIX } }] },
  });
  if (before) {
    const day = new Date(`${TODAY}T00:00:00.000Z`);
    if (before.hadRate && before.rate)
      await prisma.exchangeRate.updateMany({ where: { companyId, date: day }, data: { rate: before.rate } });
    else await prisma.exchangeRate.deleteMany({ where: { companyId, date: day } });
    // the year this run created, never an older one
    const created = await prisma.fiscalYear.findFirst({
      where: { companyId, year: { gt: before.lastYear } },
    });
    if (created) {
      await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: created.id } });
      await prisma.fiscalYear.delete({ where: { id: created.id } });
    }
  }
}

test.beforeAll(async () => {
  companyId = await demoCompanyId(prisma);
  await prisma.account.deleteMany({
    where: { companyId, OR: [{ code: CODE }, { name: { startsWith: 'E2E Cuenta ' } }] },
  });
  const mapping = await prisma.accountMapping.findUnique({
    where: { companyId_role: { companyId, role: ROLE } },
  });
  const rate = await prisma.exchangeRate.findFirst({
    where: { companyId, date: new Date(`${TODAY}T00:00:00.000Z`) },
  });
  const last = await prisma.fiscalYear.findFirst({ where: { companyId }, orderBy: { year: 'desc' } });
  before = {
    mappingAccountId: mapping?.accountId ?? null,
    hadRate: !!rate,
    rate: rate ? rate.rate.toString() : null,
    lastYear: last?.year ?? 0,
  };
});

test.afterAll(async () => {
  await restore();
  await prisma.$disconnect();
});

test(
  'search the chart, add a sub-account, map an operation to it, register the rate and create the next fiscal year',
  { tag: ['@HU-CON-01', '@HU-CON-07', '@HU-CON-08', '@HU-CON-09'] },
  async ({ page }) => {
    await login(page);

    // ── HU-CON-07 · the chart, searched ──
    await page.goto('/accounting/accounts');
    await expect(page.getByRole('heading', { name: 'Plan de cuentas' }).first()).toBeVisible();
    await expect(page.getByRole('treegrid', { name: 'Plan de cuentas' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Buscar cuentas' }).fill('Caja');
    const tree = page.getByRole('treegrid', { name: 'Plan de cuentas' });
    await expect(tree.getByRole('row', { name: /1\.1\.1\.01.*Caja/ }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Limpiar' }).click();

    // ── a sub-account under "Disponible" ──
    await page.getByTestId('accounts-expand').click();
    const disponible = tree
      .getByRole('row')
      .filter({ hasText: 'Disponible' })
      .filter({ hasText: '1.1.1' })
      .first();
    await expect(disponible).toBeVisible();
    await disponible.getByRole('button', { name: /Acciones de la cuenta 1\.1\.1/ }).click();
    await page.getByRole('menuitem', { name: 'Agregar subcuenta' }).click();
    await expect(page.locator('#account-code')).toHaveValue('1.1.1.');
    await page.getByTestId('account-save').click();
    await expect(page.locator('rs-account-form-dialog')).toContainText('Escribe el nombre de la cuenta.');
    await page.locator('#account-code').fill(CODE);
    await page.getByTestId('account-name').fill(`${PREFIX} Caja de pruebas`);
    await page.getByTestId('account-save').click();
    await expect(page.locator('rs-toast-outlet').first()).toContainText('Cuenta creada.');
    await page.getByTestId('accounts-expand').click();
    await expect(tree.getByRole('row').filter({ hasText: CODE })).toBeVisible();

    // ── HU-CON-09 · "Caja por defecto" points to the new account ──
    await page.goto('/accounting/settings');
    await expect(page.getByRole('tab', { name: 'Cuentas por operación' })).toBeVisible();
    // the picker is a combobox on a real text input: typing in it filters the list
    const picker = page.getByRole('combobox', { name: `Cuenta de ${ROLE_LABEL}` });
    await picker.click();
    await picker.fill(CODE);
    await page.getByRole('option', { name: new RegExp(CODE.replace(/\./g, '\\.')) }).click();
    await expect(page.locator('rs-toast-outlet').first()).toContainText(
      `Cuenta de «${ROLE_LABEL}» guardada.`,
    );

    // ── today's exchange rate ──
    await page.getByRole('tab', { name: 'Tipo de cambio' }).click();
    await page.getByTestId('rates-new').click();
    await page.getByTestId('rate-save').click();
    await expect(page.locator('rs-modal').last()).toContainText('Escribe un tipo de cambio mayor que cero.');
    await page.getByTestId('rate-value').fill('6,9700');
    await page.getByTestId('rate-save').click();
    await expect(page.locator('rs-toast-outlet').first()).toContainText('Tipo de cambio registrado.');
    await expect(page.locator('main')).toContainText('Bs 6,9700');

    // ── HU-CON-08 · the next fiscal year ──
    await page.goto('/accounting/fiscal-years');
    const next = (before?.lastYear ?? new Date().getFullYear()) + 1;
    await page.getByTestId('years-new').click();
    await expect(page.locator('rs-modal').last()).toContainText(`Se creará la gestión ${next}`);
    await page.getByTestId('years-create-confirm').click();
    await expect(page.locator('rs-toast-outlet').first()).toContainText(
      `Gestión ${next} creada con sus 12 períodos.`,
    );
    await expect(page.locator('main')).toContainText(`Períodos de la gestión ${next}`);
    await expect(page.locator('main')).toContainText('Enero');
    await expect(page.locator('main')).toContainText('Diciembre');
  },
);
