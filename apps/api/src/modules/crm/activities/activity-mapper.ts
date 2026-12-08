import type { Prisma } from '@prisma/client';
import { activityDelayDays, activityTiming, type ActivityItem } from '@rodasoft/domain';

/** What an activity row needs loaded to become an `ActivityItem`. */
export const ACTIVITY_INCLUDE = {
  customer: { select: { name: true } },
  contact: { select: { name: true, whatsapp: true, phone: true } },
  opportunity: { select: { number: true } },
  owner: { select: { name: true } },
} satisfies Prisma.CrmActivityInclude;

export type ActivityRow = Prisma.CrmActivityGetPayload<{ include: typeof ACTIVITY_INCLUDE }>;

export function toActivityItem(row: ActivityRow, now: Date): ActivityItem {
  const timing = activityTiming({ scheduledAt: row.scheduledAt, completedAt: row.completedAt }, now);
  return {
    id: row.id,
    type: row.type,
    customerId: row.customerId,
    customerName: row.customer.name,
    contactId: row.contactId,
    contactName: row.contact?.name ?? null,
    contactWhatsapp: row.contact ? (row.contact.whatsapp ?? row.contact.phone) : null,
    opportunityId: row.opportunityId,
    opportunityNumber: row.opportunity?.number ?? null,
    ownerId: row.ownerId,
    ownerName: row.owner.name,
    scheduledAt: row.scheduledAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    note: row.note,
    result: row.result,
    delayDays: timing === 'OVERDUE' ? activityDelayDays(row.scheduledAt, now) : 0,
    timing,
  };
}
