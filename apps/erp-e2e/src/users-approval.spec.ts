import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { choose, chooseRowAction } from './support/layout';
import { createAccessRequest, emailOf, prisma, removePeople } from './support/people';

/**
 * HU-BC-14 · Configuración › Usuarios with the demo administrator: a person who asked for access with Google (a PENDING membership, seeded
 * through the database because Google itself cannot run here) shows in "Solicitudes pendientes" with a badge on the tab; the administrator
 * enables one with a role and a branch and rejects another. The enabled one ends ACTIVE with that role and branch. Needs the demo data.
 */
const run = Date.now().toString().slice(-6);
const ASKS = emailOf('pidio', run);
const REJECTED = emailOf('rechazo', run);

test.beforeAll(async () => {
  await removePeople('pidio');
  await removePeople('rechazo');
  await createAccessRequest(ASKS, `Solicitante E2E ${run}`);
  await createAccessRequest(REJECTED, `Rechazado E2E ${run}`);
});

test.afterAll(async () => {
  await removePeople('pidio');
  await removePeople('rechazo');
  await prisma.$disconnect();
});

test('the administrator enables one request with a role and a branch and rejects another', { tag: ['@HU-BC-14'] }, async ({ page }) => {
  await login(page);
  await page.goto('/settings/users');
  const block = page.getByTestId('pending-block');
  await expect(block).toContainText('Solicitudes pendientes');
  await expect(block.getByTestId(`pending-${ASKS}`)).toContainText(`Solicitante E2E ${run}`);
  await expect(page.locator('rs-sub-nav .badge')).toBeVisible();

  // enable: the role is required
  await block.getByTestId(`user-approve-${ASKS}`).click();
  const dialog = page.getByRole('dialog', { name: 'Habilitar usuario' });
  await dialog.getByTestId('user-save').click();
  await expect(dialog).toContainText('Elige un rol.');
  await choose(page, 'user-role-field', 'Cajero', { exact: true });
  await dialog.getByText('Acceso a sucursales', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Huayna Kapac' }).check();
  await dialog.getByTestId('user-save').click();
  await expect(page.getByText('Usuario habilitado.')).toBeVisible();

  await page.getByTestId('user-search').fill(ASKS);
  const row = page.locator('rs-doc-table tbody tr').filter({ hasText: ASKS });
  await expect(row).toContainText('Cajero');
  await expect(row).toContainText('Huayna Kapac');
  await expect(row).toContainText('Activo');
  const saved = await prisma.membership.findFirstOrThrow({ where: { user: { email: ASKS } }, include: { role: true, branches: { include: { branch: true } } } });
  expect(saved).toMatchObject({ status: 'ACTIVE', allBranches: false });
  expect(saved.role?.name).toBe('Cajero');
  expect(saved.branches.map((b) => b.branch.name)).toEqual(['Huayna Kapac']);
  expect(saved.approvedAt).not.toBeNull();

  // reject the other one, after confirming
  await page.getByTestId('user-search').fill('');
  await page.getByTestId(`user-reject-${REJECTED}`).first().click();
  await page.getByTestId('user-reject-confirm').click();
  await expect(page.getByText('Solicitud rechazada.')).toBeVisible();
  await page.getByTestId('user-search').fill(REJECTED);
  const rejectedRow = page.locator('rs-doc-table tbody tr').filter({ hasText: REJECTED });
  await expect(rejectedRow).toContainText('Rechazado');
  await expect(prisma.membership.findFirstOrThrow({ where: { user: { email: REJECTED } } })).resolves.toMatchObject({ status: 'REJECTED' });

  // removing the rejected request lets the person ask again
  await chooseRowAction(rejectedRow, 'Quitar solicitud');
  await expect(page.getByText(/Solicitud quitada/)).toBeVisible();
  await expect(prisma.membership.count({ where: { user: { email: REJECTED } } })).resolves.toBe(0);
});
