/**
 * Integration test of the activity reminder (HU-CRM-10, decision #65) against the real Postgres: a pending activity due today or earlier is
 * reminded once, only when the company has the EMAIL channel, never twice, again after it is rescheduled, and never a done one.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma.service';
import { CrmActivityReminderService } from './crm-activity-reminder.service';

const prisma = new PrismaClient();
const run = randomUUID().slice(0, 8);
const service = new CrmActivityReminderService(prisma as unknown as PrismaService);
const NOW = new Date('2026-11-10T15:00:00Z'); // 11:00 in La Paz, 10 Nov
const companies: string[] = [];

async function seedCompany(label: string, channels: string[] | null) {
  const company = await prisma.company.create({
    data: { slug: `crm-${label}-${run}`, legalName: `Crm ${label} ${run} S.R.L.`, tradeName: `Crm ${label} ${run}`, nit: `${run}${label}` },
  });
  companies.push(company.id);
  if (channels) await prisma.companySetting.create({ data: { companyId: company.id, key: 'crm.reminderChannels', value: channels } });
  const user = await prisma.user.create({ data: { email: `crm-${label}-${run}@test.local`, name: `Vendedor ${label}`, passwordHash: 'x' } });
  const customer = await prisma.customer.create({ data: { companyId: company.id, name: 'Minera', documentType: 5, documentNumber: `${Math.floor(Math.random() * 1e9)}` } });
  return { company, user, customer };
}

async function seedActivity(seed: Awaited<ReturnType<typeof seedCompany>>, scheduledAt: string, over: Record<string, unknown> = {}) {
  return prisma.crmActivity.create({
    data: { companyId: seed.company.id, type: 'CALL', customerId: seed.customer.id, ownerId: seed.user.id, scheduledAt: new Date(scheduledAt), createdById: seed.user.id, ...over },
  });
}

const events = (companyId: string) => prisma.outboxEvent.findMany({ where: { companyId, type: 'crm.activity.reminder' } });

describe('CrmActivityReminderService (integration, real Postgres)', () => {
  afterAll(async () => {
    await prisma.outboxEvent.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.crmActivity.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.customer.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companySetting.deleteMany({ where: { companyId: { in: companies } } });
    // the customer code trigger keeps a counter per company
    await prisma.documentSequence.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `-${run}@test.local` } } });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.$disconnect();
  });

  it('reminds the activities due today or earlier of a company with the EMAIL channel, once', async () => {
    const a = await seedCompany('a', ['IN_APP', 'EMAIL']);
    const late = await seedActivity(a, '2026-11-08T14:00:00Z');
    const today = await seedActivity(a, '2026-11-11T02:00:00Z'); // 22:00 on the 10th in La Paz
    const tomorrow = await seedActivity(a, '2026-11-11T15:00:00Z');
    const done = await seedActivity(a, '2026-11-08T14:00:00Z', { completedAt: NOW, result: 'hecha' });

    expect(await service.remindDue(NOW)).toBeGreaterThanOrEqual(2);
    const stored = await events(a.company.id);
    expect(stored).toHaveLength(2);
    expect(stored[0]?.payload).toMatchObject({ email: `crm-a-${run}@test.local`, customer: 'Minera', type: 'Llamada' });
    const marked = async (id: string) => (await prisma.crmActivity.findUniqueOrThrow({ where: { id } })).reminderSentAt;
    expect(await marked(late.id)).not.toBeNull();
    expect(await marked(today.id)).not.toBeNull();
    expect(await marked(tomorrow.id)).toBeNull();
    expect(await marked(done.id)).toBeNull();

    expect(await service.remindDue(NOW)).toBeGreaterThanOrEqual(0);
    expect(await events(a.company.id)).toHaveLength(2);
  });

  it('sends nothing for a company without the EMAIL channel, with the default or with only IN_APP', async () => {
    const inApp = await seedCompany('b', ['IN_APP']);
    const none = await seedCompany('c', null);
    await seedActivity(inApp, '2026-11-08T14:00:00Z');
    await seedActivity(none, '2026-11-08T14:00:00Z');
    await service.remindDue(NOW);
    expect(await events(inApp.company.id)).toHaveLength(0);
    expect(await events(none.company.id)).toHaveLength(0);
  });

  it('reminds again after the activity is rescheduled', async () => {
    const d = await seedCompany('d', ['EMAIL']);
    const activity = await seedActivity(d, '2026-11-08T14:00:00Z');
    await service.remindDue(NOW);
    expect(await events(d.company.id)).toHaveLength(1);
    await prisma.crmActivity.update({ where: { id: activity.id }, data: { scheduledAt: new Date('2026-11-09T14:00:00Z'), reminderSentAt: null } });
    await service.remindDue(NOW);
    expect(await events(d.company.id)).toHaveLength(2);
  });

  it('two parallel runs write one reminder per activity', async () => {
    const e = await seedCompany('e', ['EMAIL']);
    await seedActivity(e, '2026-11-08T14:00:00Z');
    await Promise.all([service.remindDue(NOW), service.remindDue(NOW)]);
    expect(await events(e.company.id)).toHaveLength(1);
  });
});
