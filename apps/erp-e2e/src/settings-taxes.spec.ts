import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';

/**
 * HU-CFG-03 · Configuración › Impuestos y monedas with the demo administrator: IVA, IT and the base currency are shown and cannot be
 * edited, a USD exchange rate is registered for a past day and shows in the history with who registered it, and a rate of zero
 * is refused. Needs the demo data from `pnpm db:seed`. The rate goes on a day 400 days back; with no later rate it is the rate in
 * force today until the test deletes it at the end.
 */

const prisma = new PrismaClient();
let companyId = '';

/** A day far in the past, as `YYYY-MM-DD` (the date input) and `DD/MM/YYYY` (the table). */
const past = new Date(Date.now() - 400 * 86_400_000);
const iso = past.toISOString().slice(0, 10);
const shown = iso.split('-').reverse().join('/');

async function removeRate() {
  await prisma.exchangeRate.deleteMany({
    where: { companyId, currency: 'USD', date: new Date(`${iso}T00:00:00Z`) },
  });
}

/** Whether a later USD rate exists: then the one registered here does not become the rate in force today. */
let laterRate = false;

test.beforeAll(async () => {
  companyId = (await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } }))
    .id;
  await removeRate();
  laterRate =
    (await prisma.exchangeRate.count({ where: { companyId, currency: 'USD', date: { gt: new Date(`${iso}T00:00:00Z`) } } })) > 0;
});

test.afterAll(async () => {
  await removeRate();
  await prisma.$disconnect();
});

test(
  'taxes are read-only and a USD exchange rate is registered with its history',
  { tag: ['@HU-CFG-03'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/taxes');
    await expect(page.getByRole('heading', { name: 'Impuestos y monedas', level: 1 })).toBeVisible();

    // set by law: shown as figures, with no field to edit them
    const kpis = page.locator('rs-kpi-card');
    await expect(kpis.filter({ hasText: 'Moneda base' })).toContainText('BOB');
    await expect(kpis.filter({ hasText: 'IVA' })).toContainText('13 %');
    await expect(kpis.filter({ hasText: /^\s*IT/ })).toContainText('3 %');
    await expect(page.locator('main input')).toHaveCount(0);
    const today = await kpis.filter({ hasText: 'Tipo de cambio vigente hoy' }).textContent();

    // a rate of zero is refused before anything is sent
    await page.getByTestId('rates-new').click();
    const dialog = page.getByRole('dialog', { name: 'Registrar tipo de cambio' });
    await dialog.getByTestId('rate-date').fill(iso);
    await dialog.getByTestId('rate-value').fill('0');
    await dialog.getByTestId('rate-save').click();
    await expect(dialog.getByTestId('rate-value')).toHaveAttribute('aria-invalid', 'true');

    await dialog.getByTestId('rate-value').fill('6,9650');
    await dialog.getByTestId('rate-save').click();
    await expect(page.getByText('Tipo de cambio registrado.')).toBeVisible();
    await expect(dialog).toBeHidden();

    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: shown });
    await expect(row).toContainText('6,9650');
    await expect(row).toContainText('Administrador');

    // a day without its own rate uses the last one before it: with no later rate, the new one is the rate in force today
    const inForce = kpis.filter({ hasText: 'Tipo de cambio vigente hoy' });
    if (laterRate) await expect(inForce).toHaveText(today ?? '');
    else await expect(inForce).toContainText(`Bs 6,9650Del ${shown}`);
  },
);
