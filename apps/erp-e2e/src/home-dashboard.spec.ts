import { expect, test, type Page } from '@playwright/test';
import { login } from './support/auth';
import { createPerson, emailOf, PASSWORD, prisma, removePeople } from './support/people';

/**
 * HU-BC-05 · HU-BC-08 · HU-BC-06 · The role-based Home and the alerts bell. The administrator sees the figures across the top,
 * "Tareas de hoy" and the 14-day chart; a cashier only the widgets of the screens they may open; a person whose role opens
 * no source screen sees the quick-links note and an empty bell ("Todo al día"). The branch selector narrows the subtitle and the
 * branch-scoped tasks. A pending cash expense (created straight in the database, as a cashier without the approval permission
 * would have asked for it) shows in the bell badge and its drawer, and the task opens the approvals inbox. Needs the demo data
 * from `pnpm db:seed` (three branches, a cash register in Huayna Kapac). Like the other sales flows it closes the administrator's
 * open shifts and drops their pending requests in the database before and after.
 */

const ADMIN_EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';
const PREFIX = 'e2e-home';
const MINIMAL_ROLE_KEY = 'e2e-home-minimal';
const SHIFT_NUMBER = 'T-E2E-HOME';
const BRANCH = 'Huayna Kapac';
const OTHER_BRANCH = 'Sacaba';

let companyId = '';
let adminId = '';
const run = Date.now().toString(36);

async function reset() {
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true } });
  if (admin) {
    adminId = admin.id;
    await prisma.cashMovement.updateMany({ where: { userId: admin.id, status: 'PENDING' }, data: { status: 'WITHDRAWN' } });
    await prisma.approvalRequest.updateMany({
      where: { requestedById: admin.id, status: 'PENDING' },
      data: { status: 'WITHDRAWN' },
    });
    await prisma.cashShift.updateMany({
      where: { openedById: admin.id, status: 'OPEN' },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
  }
  // the shifts of the spec go away with their expenses, so the next run can create the same number again
  const shifts = await prisma.cashShift.findMany({ where: { number: SHIFT_NUMBER }, select: { id: true } });
  if (shifts.length) {
    const shiftIds = shifts.map((s) => s.id);
    const movements = await prisma.cashMovement.findMany({ where: { shiftId: { in: shiftIds } }, select: { id: true } });
    await prisma.approvalRequest.deleteMany({ where: { subjectId: { in: movements.map((m) => m.id) } } });
    await prisma.cashMovement.deleteMany({ where: { shiftId: { in: shiftIds } } });
    await prisma.cashShift.deleteMany({ where: { id: { in: shiftIds } } });
  }
  await removePeople(PREFIX);
  const role = await prisma.role.findFirst({ where: { key: MINIMAL_ROLE_KEY } });
  if (role) {
    await prisma.membership.deleteMany({ where: { roleId: role.id } });
    await prisma.role.delete({ where: { id: role.id } });
  }
}

test.beforeAll(async () => {
  const company = await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } });
  companyId = company.id;
  await reset();
});

// each test starts from a clean slate: a register holds one open shift at a time
test.afterEach(reset);

test.afterAll(async () => {
  await reset();
  await prisma.$disconnect();
});

/** The bell of the header: its label carries the count, e.g. `Alertas: 2 pendientes`. */
const bell = (page: Page) => page.getByRole('button', { name: /^Alertas/ });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Alertas y tareas' });

/** Signs in a throwaway person through the form (the shared administrator session stays untouched). */
async function signInAs(page: Page, email: string) {
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.locator('rs-shell')).toBeVisible();
}

/** A cash expense above the limit waiting for approval in a shift of the Huayna Kapac register. */
async function createPendingExpense() {
  const register = await prisma.cashRegister.findFirstOrThrow({
    where: { companyId, branch: { name: BRANCH } },
    select: { id: true },
  });
  const shift = await prisma.cashShift.create({
    data: { companyId, registerId: register.id, number: SHIFT_NUMBER, status: 'OPEN', openingFloat: '100.00', openedById: adminId },
  });
  const expense = await prisma.cashMovement.create({
    data: {
      companyId,
      shiftId: shift.id,
      type: 'EXPENSE',
      amount: '150.00',
      concept: 'SERVICES',
      reason: 'Reparación de la puerta',
      status: 'PENDING',
      userId: adminId,
    },
  });
  await prisma.approvalRequest.create({
    data: {
      companyId,
      type: 'CASH_EXPENSE',
      subjectId: expense.id,
      requestedById: adminId,
      reason: 'SERVICES',
      requesterComment: 'Reparación de la puerta',
    },
  });
}

test(
  'The administrator sees the figures, today\'s tasks and the 14-day chart',
  { tag: ['@HU-BC-05'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/');

    await expect(page.getByTestId('home-cards')).toBeVisible();
    await expect(page.getByTestId('home-sales-today')).toBeVisible();
    await expect(page.getByTestId('home-low-stock')).toBeVisible();
    await expect(page.getByTestId('home-out-of-stock')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Tareas de hoy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ventas últimos 14 días' })).toBeVisible();
    await expect(page.getByTestId('home-error')).toHaveCount(0);
    await expect(page.getByTestId('home-empty')).toHaveCount(0);
  },
);

test(
  'A cashier only sees the widgets of the screens their role opens',
  { tag: ['@HU-BC-05', '@HU-BC-06'] },
  async ({ page }) => {
    const email = emailOf(PREFIX, `${run}-cashier`);
    await createPerson(email, 'Cajero Home E2E');
    await signInAs(page, email);
    await page.goto('/');

    // the cashier may view products and invoices, but not the sales reports
    await expect(page.getByTestId('home-cards')).toBeVisible();
    await expect(page.getByTestId('home-low-stock')).toBeVisible();
    await expect(page.getByTestId('home-out-of-stock')).toBeVisible();
    await expect(page.getByTestId('home-sales-today')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Ventas últimos 14 días' })).toHaveCount(0);
    await expect(page.getByTestId('home-empty')).toHaveCount(0);
  },
);

test(
  'A role with no source screen sees the quick-links note and an empty bell',
  { tag: ['@HU-BC-05', '@HU-BC-08', '@HU-BC-06'] },
  async ({ page }) => {
    const role = await prisma.role.create({
      data: { companyId, key: MINIMAL_ROLE_KEY, name: 'Solo clientes E2E', permissions: { create: [{ permissionKey: 'crm.customers.view' }] } },
    });
    const email = emailOf(PREFIX, `${run}-minimal`);
    const { membership } = await createPerson(email, 'Mínimo Home E2E');
    await prisma.membership.update({ where: { id: membership.id }, data: { roleId: role.id } });
    await signInAs(page, email);
    await page.goto('/');

    await expect(page.getByTestId('home-empty')).toBeVisible();
    await expect(page.getByTestId('home-empty')).toContainText('Todavía no hay nada para mostrarte aquí');
    await expect(page.getByTestId('home-empty').getByRole('link').first()).toBeVisible();
    await expect(page.getByTestId('home-cards')).toHaveCount(0);

    // the bell has no badge and the drawer says everything is up to date
    await expect(bell(page)).toHaveAccessibleName('Alertas');
    await bell(page).click();
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).getByText('Todo al día')).toBeVisible();
  },
);

test(
  'The branch selector changes the subtitle and the branch-scoped tasks',
  { tag: ['@HU-BC-05', '@HU-BC-06'] },
  async ({ page }) => {
    await createPendingExpense();
    await login(page);
    await page.goto('/');
    const branch = page.getByLabel('Sucursal');

    await branch.selectOption({ label: BRANCH });
    await expect(page.getByText(`· ${BRANCH}`).first()).toBeVisible();
    await expect(page.getByTestId('task-approvals')).toBeVisible();

    // the expense belongs to a Huayna Kapac register: another branch does not list it
    await branch.selectOption({ label: OTHER_BRANCH });
    await expect(page.getByText(`· ${OTHER_BRANCH}`).first()).toBeVisible();
    await expect(page.getByText(`· ${BRANCH}`)).toHaveCount(0);
    await expect(page.getByTestId('task-approvals')).toHaveCount(0);

    await branch.selectOption({ label: 'Todas las sucursales' });
    await expect(page.getByText('· Todas las sucursales').first()).toBeVisible();
    await expect(page.getByTestId('task-approvals')).toBeVisible();
  },
);

test(
  'A pending approval shows in the bell badge and the drawer, and its task opens the approvals inbox',
  { tag: ['@HU-BC-08'] },
  async ({ page }) => {
    await createPendingExpense();
    await login(page);
    await page.goto('/');

    // the badge counts the pending tasks; the label carries the number
    await expect(bell(page)).toHaveAccessibleName(/^Alertas: \d+ pendientes?$/);

    await bell(page).click();
    await expect(drawer(page)).toBeVisible();
    const task = drawer(page).getByTestId('task-approvals');
    await expect(task).toContainText('Aprobaciones pendientes');
    await task.click();

    await expect(page).toHaveURL(/\/sales\/approvals$/);
    await expect(drawer(page)).toHaveCount(0);
  },
);
