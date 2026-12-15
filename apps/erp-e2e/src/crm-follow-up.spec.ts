import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { login } from './support/auth';
import { cleanCrm, demoCompanyId } from './support/crm';

/**
 * HU-CRM-10 · Seguimiento of the demo administrator: the week agenda (Monday to Sunday, La Paz) with its summary and the week
 * navigation; an activity three days overdue shows in "Actividades vencidas" and in the badge of the Seguimiento tab, is rescheduled
 * to tomorrow with "Reprogramar", leaves the overdue list and the badge goes down. Needs the demo data from `pnpm db:seed`. The
 * customer and its activities carry a prefix and are removed before and after.
 */

const run = Date.now().toString().slice(-8);
const PREFIX = `E2E Seguimiento ${run}`;
const CUSTOMER = `${PREFIX} Transportes`;
const EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';

const prisma = new PrismaClient();

/** A day in La Paz, `days` from today, as `YYYY-MM-DD`. */
const laPazDay = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(
    new Date(Date.now() + days * 86_400_000),
  );

test.beforeAll(async () => {
  await cleanCrm(prisma, 'E2E Seguimiento');
  const companyId = await demoCompanyId(prisma);
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, select: { id: true } });
  const customer = await prisma.customer.create({
    data: {
      companyId,
      name: CUSTOMER,
      documentType: 5,
      documentNumber: `55${run}`,
      assignedUserId: admin.id,
    },
  });
  // 10:00 in La Paz (UTC-4), three days ago
  await prisma.crmActivity.create({
    data: {
      companyId,
      type: 'CALL',
      customerId: customer.id,
      ownerId: admin.id,
      createdById: admin.id,
      scheduledAt: new Date(`${laPazDay(-3)}T14:00:00Z`),
      note: 'Confirmar pedido de rodamientos',
    },
  });
  // and a visit later this week, so the agenda of the current week has something to show (on a Sunday it is next week's: the
  // agenda checks only that the week renders)
  await prisma.crmActivity.create({
    data: {
      companyId,
      type: 'VISIT',
      customerId: customer.id,
      ownerId: admin.id,
      createdById: admin.id,
      scheduledAt: new Date(`${laPazDay(1)}T19:00:00Z`),
      note: 'Visita técnica',
    },
  });
});

test.afterAll(async () => {
  await cleanCrm(prisma, 'E2E Seguimiento');
  await prisma.$disconnect();
});

test(
  'the week agenda, and an overdue activity rescheduled from "Actividades vencidas"',
  { tag: ['@HU-CRM-10'] },
  async ({ page }) => {
    await login(page);
    await page.goto('/crm/follow-up');
    // tomorrow's visit is in this week's agenda, except on a Sunday (tomorrow starts the next week)
    const sunday =
      new Intl.DateTimeFormat('en-US', { timeZone: 'America/La_Paz', weekday: 'short' }).format(
        new Date(),
      ) === 'Sun';
    if (!sunday) await expect(page.getByTestId('follow-up-item').filter({ hasText: CUSTOMER })).toBeVisible();
    const summary = page.getByTestId('follow-up-summary');
    await expect(summary).toContainText('Programadas');
    await expect(summary).toContainText('Vencidas');

    // the week moves back and forth
    const week = await page.getByTestId('week-label').textContent();
    await page.getByTestId('week-next').click();
    await expect(page.getByTestId('week-label')).not.toHaveText(week ?? '');
    await page.getByTestId('week-prev').click();
    await expect(page.getByTestId('week-label')).toHaveText(week ?? '');

    // the badge of the tab counts the pending activities
    const tab = page
      .getByRole('navigation', { name: 'Secciones del CRM' })
      .getByRole('link', { name: /^Seguimiento/ });
    const badge = async () => Number(((await tab.textContent()) ?? '').replace(/\D/g, '') || '0');
    await expect.poll(badge).toBeGreaterThan(0);
    const before = await badge();

    await page.getByTestId('follow-up-overdue-link').click();
    await expect(page).toHaveURL(/\/crm\/follow-up\/overdue$/);
    const row = page.locator('rs-doc-table tbody tr').filter({ hasText: CUSTOMER });
    await expect(row).toContainText('Vencida');
    await expect(row).toContainText('3');

    await row.getByRole('checkbox').check();
    await page.getByTestId('overdue-reschedule').click();
    const dialog = page.getByRole('dialog', { name: 'Reprogramar actividades' });
    await dialog.getByTestId('reschedule-day').fill(laPazDay(1));
    await dialog.locator('#reschedule-time').fill('09:30');
    await dialog.getByTestId('reschedule-save').click();
    await expect(page.getByText('1 actividad reprogramada.')).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect.poll(badge).toBeLessThan(before);
  },
);
