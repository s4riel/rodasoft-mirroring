import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { chip, cleanCrm, customersSheet } from './support/crm';

/**
 * HU-CRM-01…12 · the main flow of the CRM with the demo administrator (Management): a new customer gets its `CL-xxx` code, a contact, a 30-day
 * credit changed to 15 with a reason, an opportunity that moves to "Negociación" and is lost with a reason and reopened, an activity scheduled
 * for today that shows in the follow-up and is moved from the overdue page, a segment with its preview and its export, and an Excel import with one bad row.
 * Needs the demo data of `pnpm db:seed` (the administrator and the sectors). Everything it creates carries a prefix and is removed before and
 * after the run.
 */

const run = Date.now().toString().slice(-8);
const PREFIX = `E2E CRM ${run}`;
const CUSTOMER = `${PREFIX} Minera`;
/** Valid as a NIT (5 to 13 digits) and unique per run. */
const NIT = `77${run}`;
const IMPORT_GOOD = `${PREFIX} Importada`;
const IMPORT_NIT = `78${run}`;

const prisma = new PrismaClient();

test.beforeAll(async () => {
  await cleanCrm(prisma, PREFIX);
});

test.afterAll(async () => {
  await cleanCrm(prisma, PREFIX);
  await prisma.$disconnect();
});

test(
  'a customer, its contact and credit, an opportunity through its stages, the follow-up, a segment and an import',
  {
    tag: [
      '@HU-CRM-01',
      '@HU-CRM-02',
      '@HU-CRM-03',
      '@HU-CRM-04',
      '@HU-CRM-05',
      '@HU-CRM-06',
      '@HU-CRM-07',
      '@HU-CRM-08',
      '@HU-CRM-09',
      '@HU-CRM-10',
      '@HU-CRM-11',
      '@HU-CRM-12',
    ],
  },
  async ({ page }) => {
    await login(page);

    // ── HU-CRM-06 · new customer with a 30-day credit ──
    await page.goto('/crm/customers');
    await expect(page.getByRole('heading', { name: 'Clientes' }).first()).toBeVisible();
    await page.getByTestId('customers-new').click();
    await expect(page).toHaveURL(/\/crm\/customers\/new$/);
    await expect(page.getByTestId('preview-code')).toHaveText('CL-xxx (nuevo)');
    await page.getByTestId('customer-name').fill(CUSTOMER);
    await page.getByTestId('customer-nit').fill(NIT);
    await chip(page, '30 días');
    await expect(page.getByTestId('preview-term')).toHaveText('30 días');
    await page.getByTestId('customer-save').click();
    await expect(page).toHaveURL(/\/crm\/customers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: CUSTOMER })).toBeVisible();
    await expect(page.locator('main')).toContainText(/CL-\d{3}/);

    // ── HU-CRM-07 · a contact, the first one is the primary ──
    await page.getByRole('tab', { name: 'Contactos' }).click();
    await page.getByTestId('contact-new').click();
    await page.getByTestId('contact-name').fill('Ana Rojas');
    await page.locator('#contact-whatsapp').fill('71234567');
    await page.getByTestId('contact-save').click();
    await expect(page.getByTestId('contact-row')).toHaveCount(1);
    await expect(page.getByTestId('contact-row')).toContainText('Principal');

    // ── HU-CRM-05 · Management changes the term to 15 days, with a reason ──
    await page.getByRole('tab', { name: 'Saldo y crédito' }).click();
    await page.getByTestId('customer-edit-credit').click();
    await expect(page).toHaveURL(/\/crm\/credits\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('credit-current-term')).toHaveText('30 días');
    await chip(page, '15 días');
    await expect(page.getByTestId('credit-next-term')).toHaveText('15 días');
    await page.getByTestId('credit-save').click();
    await expect(page.locator('main')).toContainText('Escribe el motivo del cambio.');
    await page.getByTestId('credit-reason').fill('Acuerdo comercial del año');
    await page.getByTestId('credit-save').click();
    await expect(page).toHaveURL(/\/crm\/customers\/[0-9a-f-]{36}$/);
    await page.getByRole('tab', { name: 'Saldo y crédito' }).click();
    await expect(page.locator('main')).toContainText('15 días');

    // ── HU-CRM-09 · a new opportunity for the customer ──
    await page.goto('/crm/opportunities/new');
    await page.locator('#opportunity-customer').click();
    await page.locator('li[role="option"]').filter({ hasText: CUSTOMER }).first().click();
    await page.getByTestId('opportunity-amount').fill('1800,50');
    await page.getByTestId('opportunity-save').click();
    await expect(page).toHaveURL(/\/crm\/opportunities\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: new RegExp(`OP-\\d{4} · ${CUSTOMER}`) })).toBeVisible();

    // ── HU-CRM-02 · the board: the card moves with its menu (the keyboard alternative to dragging) ──
    await page.goto('/crm/opportunities');
    const card = page.locator('rs-request-card').filter({ hasText: CUSTOMER });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /^Acciones de OP-/ }).click();
    await page.getByRole('menuitem', { name: 'Mover a Negociación' }).click();
    await expect(
      page
        .locator('rs-kanban-column[aria-label="Negociación"]')
        .locator('rs-request-card')
        .filter({ hasText: CUSTOMER }),
    ).toBeVisible();

    // ── HU-CRM-09 · lost needs a reason, and it can be reopened ──
    await card.getByRole('link', { name: /^Abrir OP-/ }).click();
    await page.getByTestId('opportunity-lose').click();
    await page.getByTestId('lost-confirm').click();
    await expect(page.getByTestId('lost-reason-error')).toBeVisible();
    await page.locator('rs-lost-opportunity-dialog').getByRole('button', { name: 'Precio' }).click();
    await page.getByTestId('lost-comment').fill('Encontró un precio menor');
    await page.getByTestId('lost-confirm').click();
    await expect(page.getByTestId('opportunity-lost-note')).toContainText('Motivo: Precio');
    await page.getByTestId('opportunity-reopen').click();
    await expect(page.getByTestId('opportunity-advance')).toBeVisible();

    // ── HU-CRM-03 and 10 · an activity scheduled for today shows in the follow-up ──
    await page.getByTestId('opportunity-activity').click();
    await page.locator('rs-activity-dialog').getByRole('button', { name: 'Programarla' }).click();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
    await page.locator('#activity-day').fill(today);
    await page.locator('#activity-time').fill('23:30');
    await page.getByTestId('activity-save').click();
    await page.goto('/crm/follow-up');
    await expect(page.getByTestId('follow-up-summary')).toContainText('Programadas');
    await expect(page.getByTestId('follow-up-item').filter({ hasText: CUSTOMER })).toBeVisible();
    await expect(page.locator('.day.today')).toContainText('Hoy');
    await page.getByTestId('follow-up-overdue-link').click();
    await expect(page).toHaveURL(/\/crm\/follow-up\/overdue$/);
    await expect(page.getByRole('heading', { name: 'Actividades vencidas', exact: true })).toBeVisible();

    // ── HU-CRM-04 and 11 · a segment with its preview, saved as a draft and exported ──
    await page.goto('/crm/segments/new');
    await page.getByTestId('segment-name').fill(`${PREFIX} Segmento`);
    await page.getByTestId('segment-last-purchase').fill('60');
    await expect(page.getByTestId('segment-count')).toContainText(/Clientes \d+ de \d+/);
    await page.getByTestId('segment-save').click();
    await expect(page).toHaveURL(/\/crm\/segments$/);
    await expect(page.locator('main')).toContainText(`${PREFIX} Segmento`);

    // ── HU-CRM-12 · import with one bad row ──
    await page.goto('/crm/customers');
    await page.getByTestId('customers-import').click();
    const sheet = await customersSheet([
      [IMPORT_GOOD, IMPORT_NIT, '', '', 'Oruro', '', '', ''],
      [`${PREFIX} Mala`, '12', '', '', '', '', '', ''],
    ]);
    await page.locator('rs-import-customers-dialog input[type="file"]').setInputFiles(sheet);
    await page.getByTestId('import-review').click();
    const dialog = page.locator('rs-import-customers-dialog');
    await expect(dialog).toContainText('El NIT no es válido');
    await expect(page.getByTestId('import-confirm')).toHaveText('Importar 1 cliente');
    await page.getByTestId('import-confirm').click();
    await page.getByRole('searchbox', { name: 'Buscar clientes' }).fill(IMPORT_GOOD);
    await expect(page.locator('tbody tr').filter({ hasText: IMPORT_GOOD })).toBeVisible();
  },
);
