import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  isRealDay,
  laPazDayOf,
  laPazDayStart,
  laPazInstant,
  laPazToday,
  laPazWeek,
  type ActivityAgenda,
  type ActivityAgendaQuery,
  type ActivityItem,
  type ActivitySummary,
  type CompleteActivityInput,
  type NextActivityInput,
  type OverdueActivityQuery,
  type Page,
  type PendingCount,
  type RescheduleActivitiesInput,
  type SaveCrmActivityInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { CrmVisibilityService } from '../crm-visibility.service';
import { crmErrors } from '../crm.errors';
import { CrmOptionsService } from '../options/crm-options.service';
import { ACTIVITY_INCLUDE, toActivityItem } from './activity-mapper';

const DEFAULT_PAGE_SIZE = 25;

/**
 * Follow-up activities (HU-CRM-03, 10): log a done activity or schedule one, complete a scheduled one (recording the result and, in the same
 * transaction, scheduling the next), the weekly agenda, the overdue list with rescheduling and the counter of what is due. A seller works their
 * own activities; seeing or assigning another seller's needs `crm.activities.view-all`.
 */
@Injectable()
export class ActivitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly visibility: CrmVisibilityService,
    private readonly options: CrmOptionsService,
  ) {}

  /** Logs an activity as done now, or schedules it for later. */
  async create(input: SaveCrmActivityInput): Promise<ActivityItem> {
    const userId = this.userId();
    const visibility = await this.visibility.resolve();
    const ownerId = input.ownerId ?? userId;
    if (ownerId !== userId && !visibility.activitiesAll) throw crmErrors.noPermission();
    if (ownerId !== userId && !(await this.options.isSeller(ownerId))) throw crmErrors.customerSellerInvalid();
    await this.checkContext(input.customerId, input.contactId ?? null, input.opportunityId ?? null);

    const now = new Date();
    const scheduled = input.scheduledAt ? new Date(input.scheduledAt) : null;
    if (scheduled && Number.isNaN(scheduled.getTime())) throw crmErrors.activityDateInvalid();
    const result = input.result?.trim() || null;
    if (!scheduled && !result) throw crmErrors.activityResultRequired();

    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.crmActivity.create({
        data: {
          companyId: this.companyId(),
          type: input.type,
          customerId: input.customerId,
          contactId: input.contactId ?? null,
          opportunityId: input.opportunityId ?? null,
          ownerId,
          scheduledAt: scheduled ?? now,
          completedAt: scheduled ? null : now,
          note: input.note ?? null,
          result: scheduled ? null : result,
          createdById: userId,
        },
      });
      await this.audit.log(
        { action: scheduled ? 'crm.activity.schedule' : 'crm.activity.log', entity: 'CrmActivity', entityId: row.id, after: { type: row.type, customerId: row.customerId, opportunityId: row.opportunityId, ownerId, scheduledAt: row.scheduledAt.toISOString() } },
        tx as unknown as Prisma.TransactionClient,
      );
      if (input.next) await this.scheduleNext(tx, row, input.next);
      return row.id;
    });
    return this.one(id);
  }

  /** Completes a scheduled activity with its result and, optionally, schedules the next one in the same transaction. */
  async complete(id: string, input: CompleteActivityInput): Promise<ActivityItem> {
    const result = input.result.trim();
    if (!result) throw crmErrors.activityResultRequired();
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (current.completedAt) throw crmErrors.activityAlreadyCompleted();
      const row = await tx.crmActivity.update({ where: { id }, data: { completedAt: new Date(), result } });
      await this.audit.log(
        { action: 'crm.activity.complete', entity: 'CrmActivity', entityId: id, before: { completedAt: null }, after: { completedAt: row.completedAt?.toISOString(), result } },
        tx as unknown as Prisma.TransactionClient,
      );
      if (input.next) await this.scheduleNext(tx, row, input.next);
    });
    return this.one(id);
  }

  /** Moves the pending activities to another time; their reminder goes out again. */
  async reschedule(input: RescheduleActivitiesInput): Promise<{ rescheduled: number }> {
    const scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) throw crmErrors.activityDateInvalid();
    const visibility = await this.visibility.resolve();
    return this.prisma.tenant.$transaction(async (tx) => {
      const rows = await tx.crmActivity.findMany({
        where: { id: { in: input.ids }, completedAt: null, ...(visibility.activitiesAll ? {} : { ownerId: visibility.userId }) },
        select: { id: true, scheduledAt: true },
      });
      if (rows.length === 0) return { rescheduled: 0 };
      // completedAt is checked again: an activity completed since the read must not be moved
      await tx.crmActivity.updateMany({ where: { id: { in: rows.map((row) => row.id) }, completedAt: null }, data: { scheduledAt, reminderSentAt: null } });
      await this.audit.log(
        { action: 'crm.activity.reschedule', entity: 'CrmActivity', before: { ids: rows.map((row) => row.id) }, after: { scheduledAt: scheduledAt.toISOString(), count: rows.length } },
        tx as unknown as Prisma.TransactionClient,
      );
      return { rescheduled: rows.length };
    });
  }

  async agenda(query: ActivityAgendaQuery): Promise<ActivityAgenda> {
    const now = new Date();
    const today = laPazToday(now);
    const day = query.weekOf ?? today;
    if (!isRealDay(day)) throw crmErrors.activityDateInvalid();
    const week = laPazWeek(day);
    const owner = await this.ownerWhere(query.ownerId);
    const stateWhere: Prisma.CrmActivityWhereInput =
      query.state === 'DONE' ? { completedAt: { not: null } } : query.state === 'PENDING' ? { completedAt: null } : query.state === 'OVERDUE' ? { completedAt: null, scheduledAt: { lt: laPazDayStart(today) } } : {};
    const rows = await this.prisma.tenant.crmActivity.findMany({
      where: { ...owner, ...stateWhere, scheduledAt: { gte: week.start, lt: query.state === 'OVERDUE' && laPazDayStart(today) < week.end ? laPazDayStart(today) : week.end }, ...(query.customerId ? { customerId: query.customerId } : {}), ...(query.type ? { type: query.type } : {}) },
      include: ACTIVITY_INCLUDE,
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    });
    const items = rows.map((row) => toActivityItem(row, now));
    return { from: week.from, to: week.to, today, days: week.days.map((d) => ({ day: d, items: items.filter((item) => laPazDayOf(new Date(item.scheduledAt)) === d) })) };
  }

  async summary(ownerId?: string): Promise<ActivitySummary> {
    const now = new Date();
    const week = laPazWeek(laPazToday(now));
    const owner = await this.ownerWhere(ownerId);
    const startOfToday = laPazDayStart(laPazToday(now));
    const [scheduled, overdue, doneThisWeek, withTask] = await Promise.all([
      this.prisma.tenant.crmActivity.count({ where: { ...owner, completedAt: null, scheduledAt: { gte: week.start, lt: week.end } } }),
      this.prisma.tenant.crmActivity.count({ where: { ...owner, completedAt: null, scheduledAt: { lt: startOfToday } } }),
      this.prisma.tenant.crmActivity.count({ where: { ...owner, completedAt: { gte: week.start, lt: week.end } } }),
      this.prisma.tenant.crmActivity.findMany({
        where: { ...owner, completedAt: null, opportunityId: { not: null }, opportunity: { stage: { in: ['PROSPECT', 'QUOTED', 'NEGOTIATION'] } } },
        distinct: ['opportunityId'],
        select: { opportunityId: true },
      }),
    ]);
    return { scheduled, overdue, doneThisWeek, opportunitiesWithTask: withTask.length };
  }

  /** The pending activities that are late by at least a day ("Actividades vencidas"), the oldest first. */
  async overdue(query: OverdueActivityQuery): Promise<Page<ActivityItem>> {
    const now = new Date();
    const owner = await this.ownerWhere(query.ownerId);
    const latest = query.minDelayDays ? laPazDayStart(addDays(laPazToday(now), -(query.minDelayDays - 1))) : laPazDayStart(laPazToday(now));
    const where: Prisma.CrmActivityWhereInput = { ...owner, completedAt: null, scheduledAt: { lt: latest }, ...(query.type ? { type: query.type } : {}) };
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const [rows, total] = await Promise.all([
      this.prisma.tenant.crmActivity.findMany({ where, include: ACTIVITY_INCLUDE, orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.tenant.crmActivity.count({ where }),
    ]);
    return { items: rows.map((row) => toActivityItem(row, now)), total, page, pageSize };
  }

  /** What is due: late activities plus the ones today (the badge of the menu and the daily toast). */
  async pendingCount(): Promise<PendingCount> {
    const now = new Date();
    const today = laPazToday(now);
    const owner = await this.ownerWhere(undefined);
    const [overdue, due] = await Promise.all([
      this.prisma.tenant.crmActivity.count({ where: { ...owner, completedAt: null, scheduledAt: { lt: laPazDayStart(today) } } }),
      this.prisma.tenant.crmActivity.count({ where: { ...owner, completedAt: null, scheduledAt: { gte: laPazDayStart(today), lt: laPazDayStart(addDays(today, 1)) } } }),
    ]);
    return { overdue, today: due, total: overdue + due };
  }

  /** History of a customer or an opportunity, newest first. */
  async history(filter: { customerId?: string; opportunityId?: string }): Promise<ActivityItem[]> {
    if (!filter.customerId && !filter.opportunityId) throw crmErrors.invalidFilter('customerId');
    const visibility = await this.visibility.resolve();
    if (filter.customerId) {
      const customer = await this.prisma.tenant.customer.findFirst({ where: { id: filter.customerId, ...visibility.customerWhere }, select: { id: true } });
      if (!customer) throw crmErrors.customerNotFound();
    }
    if (filter.opportunityId) {
      const opportunity = await this.prisma.tenant.opportunity.findFirst({ where: { id: filter.opportunityId, ...visibility.opportunityWhere }, select: { id: true } });
      if (!opportunity) throw crmErrors.opportunityNotFound();
    }
    // a seller reads their own activities; reading another seller's needs `crm.activities.view-all`
    const owner = visibility.activitiesAll ? {} : { ownerId: visibility.userId };
    const rows = await this.prisma.tenant.crmActivity.findMany({ where: { ...filter, ...owner }, include: ACTIVITY_INCLUDE, orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }], take: 200 });
    const now = new Date();
    return rows.map((row) => toActivityItem(row, now));
  }

  private async scheduleNext(tx: TenantTransaction, from: Prisma.CrmActivityGetPayload<object>, next: NextActivityInput): Promise<void> {
    if (!isRealDay(next.day)) throw crmErrors.activityDateInvalid();
    const scheduledAt = laPazInstant(next.day, next.time);
    const created = await tx.crmActivity.create({
      data: {
        companyId: from.companyId,
        type: from.type,
        customerId: from.customerId,
        contactId: from.contactId,
        opportunityId: from.opportunityId,
        ownerId: from.ownerId,
        scheduledAt,
        note: next.note ?? null,
        previousActivityId: from.id,
        createdById: this.userId(),
      },
    });
    await this.audit.log(
      { action: 'crm.activity.schedule', entity: 'CrmActivity', entityId: created.id, after: { type: created.type, customerId: created.customerId, previousActivityId: from.id, scheduledAt: scheduledAt.toISOString() } },
      tx as unknown as Prisma.TransactionClient,
    );
  }

  /** The contact and the opportunity must belong to the customer, and the customer must be visible to the caller. */
  private async checkContext(customerId: string, contactId: string | null, opportunityId: string | null): Promise<void> {
    const visibility = await this.visibility.resolve();
    const customer = await this.prisma.tenant.customer.findFirst({ where: { id: customerId, ...visibility.customerWhere }, select: { id: true } });
    if (!customer) throw crmErrors.customerNotFound();
    if (contactId) {
      const contact = await this.prisma.tenant.customerContact.findFirst({ where: { id: contactId, customerId }, select: { id: true } });
      if (!contact) throw crmErrors.activityContactMismatch();
    }
    if (opportunityId) {
      const opportunity = await this.prisma.tenant.opportunity.findFirst({ where: { id: opportunityId, customerId }, select: { id: true } });
      if (!opportunity) throw crmErrors.activityOpportunityMismatch();
    }
  }

  private async lock(tx: TenantTransaction, id: string) {
    const visibility = await this.visibility.resolve();
    const row = await tx.crmActivity.findFirst({ where: { id, ...(visibility.activitiesAll ? {} : { ownerId: visibility.userId }) } });
    if (!row) throw crmErrors.activityNotFound();
    await tx.$queryRaw`SELECT id FROM crm_activities WHERE id = ${id}::uuid FOR UPDATE`;
    const locked = await tx.crmActivity.findFirst({ where: { id } });
    if (!locked) throw crmErrors.activityNotFound();
    return locked;
  }

  /** Whose activities the caller asks for: their own, or another seller's (or everyone's) with `crm.activities.view-all`. */
  private async ownerWhere(ownerId: string | undefined): Promise<Prisma.CrmActivityWhereInput> {
    const visibility = await this.visibility.resolve();
    if (!ownerId || ownerId === visibility.userId) return { ownerId: visibility.userId };
    if (!visibility.activitiesAll) throw crmErrors.noPermission();
    return ownerId === 'ALL' ? {} : { ownerId };
  }

  private async one(id: string): Promise<ActivityItem> {
    const row = await this.prisma.tenant.crmActivity.findFirst({ where: { id }, include: ACTIVITY_INCLUDE });
    if (!row) throw crmErrors.activityNotFound();
    return toActivityItem(row, new Date());
  }

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('CRM outside a company context');
    return companyId;
  }

  private userId(): string {
    const userId = this.cls.get('userId');
    if (!userId) throw new Error('CRM outside a user context');
    return userId;
  }
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

