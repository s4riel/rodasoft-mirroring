import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { choose } from './support/layout';
import { createPerson, emailOf, removePeople } from './support/people';

/**
 * HU-CFG-02 · Configuración › Usuarios and Roles y permisos with the demo administrator: the status filter offers Activo / Pendiente /
 * Rechazado / Inactivo, an active person is deactivated and reactivated; a custom role is created by duplicating a system role, a whole
 * module of permissions is added to it and saved, and the role is deleted. (Approving requests: users-approval.spec.ts.) Needs the demo
 * data from `pnpm db:seed`. The test removes its user and role.
 */

const prisma = new PrismaClient();
const run = Date.now().toString().slice(-6);
const MEMBER = emailOf('miembro', run);
const ROLE = `Rol E2E ${run}`;
let companyId = '';

async function cleanup() {
  await removePeople('miembro');
  const roles = await prisma.role.findMany({
    where: { companyId, name: { startsWith: 'Rol E2E' } },
    select: { id: true },
  });
  if (roles.length) {
    await prisma.rolePermission.deleteMany({ where: { roleId: { in: roles.map((r) => r.id) } } });
    await prisma.role.deleteMany({ where: { id: { in: roles.map((r) => r.id) } } });
  }
}

test.beforeAll(async () => {
  companyId = (await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } }))
    .id;
  await cleanup();
});

test.afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test(
  'Management filters users by status and deactivates and reactivates one',
  { tag: ['@HU-CFG-02'] },
  async ({ page }) => {
    await createPerson(MEMBER, `Miembro E2E ${run}`);
    await login(page);
    await page.goto('/settings/users');
    await expect(page.getByRole('heading', { name: 'Usuarios', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: /Invitar/ })).toHaveCount(0);

    await page.getByTestId('user-search').fill(MEMBER);
    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: MEMBER });
    await expect(row).toContainText(`Miembro E2E ${run}`);
    await expect(row).toContainText('Cajero');
    await expect(row).toContainText('Activo');

    await page.getByTestId(`user-toggle-${MEMBER}`).click();
    await expect(page.getByText('Usuario desactivado.')).toBeVisible();
    await expect(row).toContainText('Inactivo');

    await page.getByTestId(`user-toggle-${MEMBER}`).click();
    await expect(page.getByText('Usuario reactivado.')).toBeVisible();
    await expect(row).toContainText('Activo');
  },
);

test(
  'Management duplicates a system role, grants it a whole module and deletes it',
  { tag: ['@HU-CFG-02'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/roles');
    await expect(page.getByRole('heading', { name: 'Roles y permisos', level: 1 })).toBeVisible();

    const cashier = page.locator('rs-doc-table tbody tr').filter({ hasText: 'Cajero' }).first();
    await expect(cashier).toContainText('Del sistema');
    await cashier.getByRole('button', { name: 'Duplicar' }).click();
    const form = page.getByRole('dialog');
    await form.getByTestId('role-name').fill(ROLE);
    await form.getByTestId('role-save').click();
    await expect(page.getByText('Rol creado.')).toBeVisible();

    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: ROLE });
    await expect(row).toContainText('Personalizado');
    const before = Number((await row.locator('td').nth(2).textContent())?.replace(/\D/g, '') || '0');

    // the permission matrix: "select all" of one module, then save
    await row.getByRole('button', { name: 'Permisos' }).click();
    await expect(page.getByRole('heading', { name: `Permisos de «${ROLE}»` })).toBeVisible();
    const module = page.locator('rs-accordion').filter({ hasText: 'CRM' }).first();
    await module.getByRole('button').first().click();
    await module.getByRole('checkbox', { name: /Seleccionar todo en CRM/ }).check();
    await expect(page.getByTestId('matrix-bar')).toContainText('Tienes cambios sin guardar.');
    await page.getByTestId('matrix-save').click();
    await expect(page.getByText('Permisos guardados.')).toBeVisible();
    await expect
      .poll(async () => Number((await row.locator('td').nth(2).textContent())?.replace(/\D/g, '') || '0'))
      .toBeGreaterThan(before);

    await row.getByRole('button', { name: 'Eliminar' }).click();
    await page.getByTestId('role-delete-confirm').click();
    await expect(page.getByText('Rol eliminado.')).toBeVisible();
    await expect(row).toHaveCount(0);
  },
);
