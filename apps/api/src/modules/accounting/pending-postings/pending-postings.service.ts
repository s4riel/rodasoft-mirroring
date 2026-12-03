import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { REVERSAL_REASON_MAX, REVERSAL_REASON_MIN, type PendingPostingItem, type PendingPostingListResponse } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { dayOf } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { EntrySourcesService } from '../entries/entry-sources.service';

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

export type PendingStatusFilter = 'WAITING' | 'RESOLVED' | 'DISMISSED' | 'ALL';

/** The "En espera" inbox (HU-CON-02): events that could not become an entry yet. Retrying asks the worker again; dismissing is audited and needs a reason. */
@Injectable()
export class PendingPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly sources: EntrySourcesService,
  ) {}

  async list(status: PendingStatusFilter = 'WAITING'): Promise<PendingPostingListResponse> {
    const [rows, waiting] = await Promise.all([
      this.prisma.tenant.pendingPosting.findMany({ where: status === 'ALL' ? {} : { status }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 }),
      this.prisma.tenant.pendingPosting.count({ where: { status: 'WAITING' } }),
    ]);
    const sources = await this.sources.resolve(rows.map((row) => ({ type: row.sourceType, id: row.sourceId })));
    const items: PendingPostingItem[] = rows.map((row) => ({
      id: row.id,
      event: row.event,
      source: sources.get(`${row.sourceType}:${row.sourceId}`) ?? { type: row.sourceType, id: row.sourceId, number: row.sourceNumber, route: null },
      sourceDate: row.sourceDate ? dayOf(row.sourceDate) : null,
      reasonCode: row.reasonCode,
      reasonDetail: row.reasonDetail,
      status: row.status,
      attempts: row.attempts,
      lastAttemptAt: row.lastAttemptAt.toISOString(),
      resolvedEntryId: row.resolvedEntryId,
      dismissReason: row.dismissReason,
    }));
    return { items, waiting };
  }

  /** Asks the worker to build the entry again with the same payload (after the mapping, the account or the period was fixed). */
  async retry(id: string): Promise<{ queued: true }> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await this.lockWaiting(tx, id);
      // a second click before the worker answered must not queue it twice
      const key = `entry-generate:${id}:${row.attempts}`;
      const queued = await asTx(tx).outboxEvent.findFirst({ where: { idempotencyKey: key }, select: { id: true } });
      if (queued) return;
      await this.outbox.publish('entry.generate', { pendingPostingId: id }, { tx, idempotencyKey: key });
      await this.audit.log({ action: 'accounting.pending.retry', entity: 'PendingPosting', entityId: id, after: { event: row.event, attempts: row.attempts } }, asTx(tx));
    });
    return { queued: true };
  }

  async dismiss(id: string, reason: string): Promise<void> {
    const text = (reason ?? '').trim();
    if (text.length < REVERSAL_REASON_MIN || text.length > REVERSAL_REASON_MAX) throw accountingErrors.dismissReasonRequired();
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await this.lockWaiting(tx, id);
      await tx.pendingPosting.update({ where: { id }, data: { status: 'DISMISSED', dismissedAt: new Date(), dismissedById: this.cls.get('userId') ?? null, dismissReason: text } });
      await this.audit.log({ action: 'accounting.pending.dismiss', entity: 'PendingPosting', entityId: id, before: { status: 'WAITING', event: row.event }, after: { status: 'DISMISSED', reason: text } }, asTx(tx));
    });
  }

  private async lockWaiting(tx: TenantTransaction, id: string): Promise<{ event: string; attempts: number }> {
    const companyId = this.cls.get('companyId') ?? '';
    const [row] = await tx.$queryRaw<{ status: string; event: string; attempts: number }[]>`
      SELECT status::text AS status, event, attempts FROM pending_postings WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!row) throw accountingErrors.pendingPostingNotFound();
    if (row.status !== 'WAITING') throw accountingErrors.pendingPostingNotWaiting();
    return { event: row.event, attempts: row.attempts };
  }
}
