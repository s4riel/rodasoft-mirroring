import { PrismaClient } from '@prisma/client';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { login } from './support/auth';
import { createLimitedUser, LIMITED_PASSWORD, removeLimitedUser, type LimitedUser } from './support/reports-data';
import { scope } from './support/purchasing';

/**
 * HU-REP-01, HU-REP-02, HU-REP-05, HU-REP-06, HU-CON-35 · The reports side menu: each area appears only for whoever holds its permission,
 * a direct link to an area they do not hold sends them home, and "Salir de Reportes" goes back to Inicio. The people are throwaway: one
 * holds only `reports.finance.view`, the other no reports permission at all. Needs the demo data from `pnpm db:seed`.
 */

const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const prisma = new PrismaClient();
let companyId = '';
let finance: LimitedUser;
let nobody: LimitedUser;

test.beforeAll(async () => {
  companyId = (await scope(prisma, EMAIL)).companyId;
  finance = await createLimitedUser(prisma, companyId, 'menu-fin', ['reports.finance.view']);
  nobody = await createLimitedUser(prisma, companyId, 'menu-none', []);
});

test.afterAll(async () => {
  await removeLimitedUser(prisma, companyId, 'menu-fin');
  await removeLimitedUser(prisma, companyId, 'menu-none');
  await prisma.$disconnect();
});

const menu = (page: Page) => page.getByRole('navigation', { name: 'Reportes', exact: true });
/** The title of an area in the sidebar (a caption above its links). */
const areaTitle = (page: Page, name: string) => menu(page).getByText(name, { exact: true });
const AREAS = ['Ventas', 'Inventario', 'Compras', 'Finanzas', 'Fiscal', 'Auditoría'];

async function signInAs(browser: Browser, user: LimitedUser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.locator('#email').fill(user.email);
  await page.locator('#password').fill(LIMITED_PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test('the administrator sees the six areas, each with its reports', { tag: ['@HU-REP-01', '@HU-REP-05', '@HU-REP-06'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports');

  for (const area of AREAS) await expect(areaTitle(page, area)).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Resumen', exact: true })).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Stock valorizado', exact: true })).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Libros de IVA', exact: true })).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Bitácora de auditoría', exact: true })).toBeVisible();
});

test('"Salir de Reportes" goes to Inicio and brings the modules menu back', { tag: ['@HU-REP-01'] }, async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  const modules = page.getByRole('navigation', { name: 'Módulos', exact: true });
  await expect(menu(page)).toBeVisible();
  await expect(modules).toHaveCount(0);

  await menu(page).getByRole('link', { name: 'Salir de Reportes', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(modules).toBeVisible();
  await expect(modules.getByRole('link', { name: 'Inicio', exact: true })).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
});

test('whoever holds one reports permission sees only that area, and a direct link to another goes home', { tag: ['@HU-REP-01', '@HU-REP-02', '@HU-REP-05', '@HU-REP-06'] }, async ({ browser }) => {
  const page = await signInAs(browser, finance);
  await page.goto('/reports');

  await expect(areaTitle(page, 'Finanzas')).toBeVisible();
  for (const hidden of ['Ventas', 'Inventario', 'Compras', 'Fiscal', 'Auditoría']) await expect(areaTitle(page, hidden)).toHaveCount(0);
  await expect(menu(page).getByRole('link', { name: 'Flujo de caja', exact: true })).toBeVisible();

  for (const path of ['/reports/sales/summary', '/reports/inventory/valuation', '/reports/fiscal/vat-books', '/reports/audit']) {
    await page.goto(path);
    await expect(page).not.toHaveURL(/\/reports\//);
  }
  await page.context().close();
});

test('a person with no reports permission has no reports section', { tag: ['@HU-REP-01', '@HU-REP-06'] }, async ({ browser }) => {
  const page = await signInAs(browser, nobody);
  await page.goto('/reports');
  await expect(page).not.toHaveURL(/\/reports/);
  await page.goto('/reports/sales/summary');
  await expect(page).not.toHaveURL(/\/reports\//);
  await expect(page.getByTestId('kpi-net-sales')).toHaveCount(0);
  await page.context().close();
});
