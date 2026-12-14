import { PrismaClient } from '@prisma/client';
import { expect, Page, test } from '@playwright/test';
import { login } from './support/auth';
import { waitForMail } from './support/mail';

/**
 * HU-CFG-02 · Configuración › Usuarios and Roles y permisos with the demo administrator: a person is invited with a role and one
 * branch, shows as "Invitado" and gets the invitation e-mail (Mailpit, through the outbox and the worker), the invitation is resent
 * and the user deactivated; a custom role is created by duplicating a system role, a whole module of permissions is added to it and
 * saved, and the role is deleted. Needs the demo data from `pnpm db:seed`, the worker and Mailpit. The test removes its user and role.
 */

const prisma = new PrismaClient();
const run = Date.now().toString().slice(-6);
const INVITEE = `invitado-${run}@rodalaser.test`;
const ROLE = `Rol E2E ${run}`;
let companyId = '';

/** Chooses an option of an `rs-select` by its inputId and the option label. */
async function choose(page: Page, inputId: string, label: string) {
  await page.locator(`#${inputId}`).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

async function cleanup() {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: 'invitado-', endsWith: '@rodalaser.test' } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (ids.length) {
    await prisma.invitation.deleteMany({ where: { membership: { userId: { in: ids } } } });
    await prisma.membershipBranch.deleteMany({ where: { membership: { userId: { in: ids } } } });
    await prisma.membership.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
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
  'Management invites a user to one branch, the e-mail arrives, the invitation is resent and the user deactivated',
  { tag: ['@HU-CFG-02'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/settings/users');
    await expect(page.getByRole('heading', { name: 'Usuarios', level: 1 })).toBeVisible();

    await page.getByTestId('user-invite').click();
    const dialog = page.getByRole('dialog', { name: 'Invitar usuario' });
    await dialog.getByTestId('user-email').fill(INVITEE);
    await dialog.getByTestId('user-name').fill(`Invitado E2E ${run}`);
    await choose(page, 'user-role-field', 'Cajero');
    // only one branch: switch "all branches" off and tick it
    // the native input sits under the visible track, so the label is what a user clicks
    await dialog.getByText('Acceso a sucursales', { exact: true }).click();
    await expect(dialog.getByRole('switch', { name: 'Acceso a sucursales' })).not.toBeChecked();
    await dialog.getByRole('checkbox', { name: 'Huayna Kapac' }).check();
    await dialog.getByTestId('user-save').click();
    await expect(page.getByText('Invitación enviada.')).toBeVisible();

    await page.getByTestId('user-search').fill(INVITEE);
    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: INVITEE });
    await expect(row).toContainText(`Invitado E2E ${run}`);
    await expect(row).toContainText('Cajero');
    await expect(row).toContainText('Huayna Kapac');
    await expect(row).toContainText('Invitado');

    // the invitation e-mail with its link
    const mail = await waitForMail(INVITEE);
    expect(mail.Subject).toMatch(/invita/i);

    await page.getByTestId(`user-resend-${INVITEE}`).click();
    await expect(page.getByText('Invitación reenviada.')).toBeVisible();

    await page.getByTestId(`user-toggle-${INVITEE}`).click();
    await expect(page.getByText('Usuario desactivado.')).toBeVisible();
    await expect(row).toContainText('Inactivo');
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
