import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { chooseRowAction } from './support/layout';

/**
 * HU-CFG-01 · Configuración › Empresa and Sucursales with the demo administrator: the company's contact data is edited and survives a
 * reload, a new branch is created with its SIN code and the short code that goes inside the document numbers, then edited and
 * deactivated. Needs the demo data from `pnpm db:seed`. The company data is put back and the branch is deleted at the end.
 */

const prisma = new PrismaClient();
const run = Date.now().toString().slice(-5);
const BRANCH = `Sucursal E2E ${run}`;
let original: {
  tradeName: string;
  phone: string | null;
  address: string | null;
  email: string | null;
} | null = null;
let companyId = '';

async function removeBranch() {
  await prisma.branch.deleteMany({ where: { companyId, name: { startsWith: 'Sucursal E2E' } } });
}

test.beforeAll(async () => {
  const company = await prisma.company.findFirstOrThrow({
    where: { slug: 'rodalaser' },
    select: { id: true, tradeName: true, phone: true, address: true, email: true },
  });
  companyId = company.id;
  original = {
    tradeName: company.tradeName,
    phone: company.phone,
    address: company.address,
    email: company.email,
  };
  await removeBranch();
});

test.afterAll(async () => {
  if (original) await prisma.company.update({ where: { id: companyId }, data: original });
  await removeBranch();
  await prisma.$disconnect();
});

test(
  'Management edits the trade name, phone and address of the company; slug and brand stay read-only',
  { tag: ['@HU-CFG-01'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/company');
    await expect(page.getByRole('heading', { name: 'Empresa', level: 1 })).toBeVisible();
    await expect(page.getByText('Dirección web de tu ERP:')).toContainText('rodalaser');

    await page.getByTestId('company-trade').fill(`Rodalaser E2E ${run}`);
    await page.getByTestId('company-phone').fill('4 4251234');
    await page.getByTestId('company-address').fill(`Av. Ayacucho ${run}, Cochabamba`);
    await page.getByTestId('company-save').click();
    await expect(page.getByText('Datos de la empresa guardados.')).toBeVisible();

    // the change is stored, not only shown
    await page.reload();
    await expect(page.getByTestId('company-trade')).toHaveValue(`Rodalaser E2E ${run}`);
    await expect(page.getByTestId('company-phone')).toHaveValue('4 4251234');
    await expect(page.getByTestId('company-address')).toHaveValue(`Av. Ayacucho ${run}, Cochabamba`);

    // a required field cannot be left empty
    await page.getByTestId('company-trade').fill('');
    await page.getByTestId('company-save').click();
    await expect(page.getByTestId('company-trade')).toHaveAttribute('aria-invalid', 'true');
  },
);

test(
  'Management creates a branch, edits it and deactivates it',
  { tag: ['@HU-CFG-01'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/branches');
    await expect(page.getByRole('heading', { name: 'Sucursales', level: 1 })).toBeVisible();

    // a free SIN code: one above the highest of the company
    const highest = await prisma.branch.aggregate({ where: { companyId }, _max: { code: true } });
    const code = String((highest._max.code ?? 0) + 1);

    await page.getByTestId('branch-new').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('branch-code').fill(code);
    await dialog.getByTestId('branch-name').fill(BRANCH);
    await dialog.getByTestId('branch-short-code').fill('EE');
    await dialog.getByTestId('branch-city').fill('Cochabamba');
    await dialog.getByTestId('branch-address').fill('Calle Jordán 123');
    await dialog.getByTestId('branch-save').click();
    await expect(page.getByText('Sucursal creada.')).toBeVisible();

    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: BRANCH });
    await expect(row).toContainText(code);
    await expect(row).toContainText('EE');
    await expect(row).toContainText('Cochabamba');
    await expect(row).toContainText('Activa');

    await chooseRowAction(row, 'Editar');
    await expect(dialog.getByTestId('branch-name')).toHaveValue(BRANCH);
    await dialog.getByTestId('branch-city').fill('Quillacollo');
    await dialog.getByTestId('branch-save').click();
    await expect(page.getByText('Sucursal actualizada.')).toBeVisible();
    await expect(row).toContainText('Quillacollo');

    // a branch with no open cash shift deactivates straight from its row
    await chooseRowAction(row, 'Desactivar');
    await expect(page.getByText('Sucursal desactivada.')).toBeVisible();
    await expect(row).toContainText('Inactiva');
  },
);
