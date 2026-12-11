import { Injectable } from '@nestjs/common';
import {
  ASSET_REASON_MAX,
  ASSET_REASON_MIN,
  Decimal,
  addMonths,
  depreciationPreview,
  depreciationRunMachine,
  fixedAssetMachine,
  formatEntryNumber,
  isPeriod,
  laPazToday,
  needsDepreciation,
  periodReachedLastDay,
  type DepreciationPreviewResponse,
  type DepreciationRunCancelRequest,
  type DepreciationRunRow,
  type DepreciationRunsResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { asClient } from '../../purchasing/purchasing-transaction';
import { isUniqueViolation } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { ASSET_WITH_LINES, lockDepreciation, toDepreciable, WRITE_OPTIONS } from './fixed-assets.shared';

type Db = Pick<TenantTransaction, 'fixedAsset' | 'depreciationRun' | 'accountingPeriod'>;

/**
 * The monthly depreciation (HU-CON-30): a preview per asset, then one run per month that stores its lines and posts one entry through the outbox
 * (`depreciation-run.posted`, source type `DEPRECIATION_RUN`). Runs go in order, only the latest one of an open month can be cancelled, and everything that
 * writes takes the company lock of the depreciation first, so two runs of the same month and a run against a disposal never race.
 */
@Injectable()
export class DepreciationRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly guard: AccountingPeriodGuard,
  ) {}

  async list(): Promise<DepreciationRunsResponse> {
    const rows = await this.prisma.tenant.depreciationRun.findMany({ orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], take: 120 });
    const entries = rows.length > 0
      ? await this.prisma.tenant.journalEntry.findMany({
          where: { sourceType: 'DEPRECIATION_RUN', sourceId: { in: rows.map((row) => row.id) }, sourceEvent: 'depreciation-run.posted', status: { in: ['POSTED', 'REVERSED'] } },
          select: { id: true, type: true, number: true, sourceId: true, fiscalYear: { select: { year: true } } },
        })
      : [];
    const latest = rows.find((row) => row.status === 'POSTED');
    const periods = await this.prisma.tenant.accountingPeriod.findMany({ where: { period: { in: [...new Set(rows.map((row) => row.period))] } }, select: { period: true, status: true } });
    const open = new Set(periods.filter((period) => period.status === 'OPEN').map((period) => period.period));
    const disposed = latest
      ? await this.prisma.tenant.depreciationRunLine.count({ where: { runId: latest.id, asset: { status: { in: ['DISPOSED', 'SOLD'] } } } })
      : 0;
    const posted = latest?.period;
    return {
      rows: rows.map((row): DepreciationRunRow => {
        const entry = entries.find((item) => item.sourceId === row.id);
        return {
          id: row.id,
          period: row.period,
          status: row.status,
          total: row.total.toFixed(2),
          assetCount: row.assetCount,
          entry: entry && entry.number !== null && entry.fiscalYear ? { id: entry.id, number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) } : null,
          cancelReason: row.cancelReason,
          createdAt: row.createdAt.toISOString(),
          canCancel: row.id === latest?.id && row.status === 'POSTED' && Boolean(entry) && open.has(row.period) && disposed === 0,
        };
      }),
      suggestedPeriod: posted ? addMonths(posted, 1) : this.currentPeriod(),
    };
  }

  /** What a run of `period` would post and, when it cannot be posted, why. */
  async preview(period: string): Promise<DepreciationPreviewResponse> {
    this.checkPeriod(period);
    const db = this.prisma.tenant as unknown as Db;
    const { preview, blocked } = await this.evaluate(db, period);
    const assets = preview.lines.length > 0 ? await this.prisma.tenant.fixedAsset.findMany({ where: { id: { in: preview.lines.map((line) => line.assetId) } }, select: { id: true, number: true, name: true, category: { select: { name: true } }, costCenter: { select: { name: true } } } }) : [];
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    return {
      period,
      total: preview.total,
      blocked,
      lines: preview.lines.map((line) => {
        const asset = byId.get(line.assetId);
        return { ...line, number: asset?.number ?? '', name: asset?.name ?? '', categoryName: asset?.category.name ?? '', costCenterName: asset?.costCenter?.name ?? null };
      }),
    };
  }

  /** Posts the depreciation of a month: the lines are recomputed under the lock, so what is posted is what the preview of that moment showed. */
  async post(period: string): Promise<DepreciationRunRow> {
    this.checkPeriod(period);
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const id = await this.prisma.tenant
      .$transaction(async (tx) => {
        await lockDepreciation(tx, companyId);
        await this.guard.assertOpen(tx, companyId, period);
        const { preview, blocked } = await this.evaluate(tx, period, false);
        if (blocked === 'RUN_ALREADY_POSTED') throw accountingErrors.runAlreadyPosted(period);
        if (blocked === 'DEPRECIATION_MONTH_NOT_ENDED') throw accountingErrors.depreciationMonthNotEnded(period);
        if (blocked === 'PREVIOUS_RUN_MISSING') throw accountingErrors.previousRunMissing(addMonths(period, -1));
        if (blocked === 'NOTHING_TO_DEPRECIATE') throw accountingErrors.nothingToDepreciate(period);
        const run = await tx.depreciationRun.create({
          select: { id: true },
          data: { companyId, period, total: preview.total, assetCount: preview.lines.length, createdById: userId },
        });
        await tx.depreciationRunLine.createMany({ data: preview.lines.map((line) => ({ companyId, runId: run.id, assetId: line.assetId, amount: line.amount, accumulatedAfter: line.accumulatedAfter, bookValueAfter: line.bookValueAfter })) });
        // an asset whose base is used up leaves the depreciating state with this run
        const assets = await tx.fixedAsset.findMany({ where: { id: { in: preview.lines.map((line) => line.assetId) } }, select: { id: true, status: true, acquisitionValue: true, residualValue: true } });
        const finished: string[] = [];
        for (const asset of assets) {
          const line = preview.lines.find((item) => item.assetId === asset.id);
          const base = Decimal.of(asset.acquisitionValue.toFixed(2)).sub(Decimal.of(asset.residualValue.toFixed(2)));
          if (line && Decimal.of(line.accumulatedAfter).cmp(base) >= 0 && fixedAssetMachine.can(asset.status, 'fullyDepreciate')) {
            await tx.fixedAsset.update({ where: { id: asset.id }, data: { status: fixedAssetMachine.next(asset.status, 'fullyDepreciate') } });
            finished.push(asset.id);
          }
        }
        await this.outbox.publish(
          'depreciation-run.posted',
          { runId: run.id, period, total: preview.total, assetCount: preview.lines.length, userId },
          { tx: asClient(tx), companyId, idempotencyKey: `depreciation-run.posted:${run.id}` },
        );
        await this.audit.log({ action: 'accounting.depreciation-run.post', entity: 'DepreciationRun', entityId: run.id, after: { period, total: preview.total, assetCount: preview.lines.length, assetIds: preview.lines.map((line) => line.assetId), fullyDepreciated: finished } }, asClient(tx));
        return run.id;
      }, WRITE_OPTIONS)
      .catch((error: unknown) => {
        // the partial unique index of posted runs: another request got there first
        if (isUniqueViolation(error)) throw accountingErrors.runAlreadyPosted(period);
        throw error;
      });
    return this.row(id);
  }

  /** Cancels the latest run of an open month with a reason: the worker posts the mirror of its entry and the assets that it finished depreciate again. */
  async cancel(id: string, input: DepreciationRunCancelRequest): Promise<DepreciationRunRow> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const reason = input.reason.trim();
    if (reason.length < ASSET_REASON_MIN || reason.length > ASSET_REASON_MAX) throw accountingErrors.runReasonRequired();
    await this.prisma.tenant.$transaction(async (tx) => {
      await lockDepreciation(tx, companyId);
      await tx.$queryRaw`SELECT id FROM depreciation_runs WHERE id = ${id}::uuid FOR UPDATE`;
      const run = await tx.depreciationRun.findFirst({ where: { id }, include: { lines: { select: { assetId: true, asset: { select: { id: true, status: true } } } } } });
      if (!run) throw accountingErrors.runNotFound();
      if (!depreciationRunMachine.can(run.status, 'cancel')) throw accountingErrors.runAlreadyCancelled();
      const latest = await tx.depreciationRun.findFirst({ where: { status: 'POSTED' }, orderBy: { period: 'desc' }, select: { id: true } });
      if (latest?.id !== id) throw accountingErrors.runNotLatest();
      await this.guard.assertOpen(tx, companyId, run.period);
      // not booked yet (the worker is behind or parked it): there would be no entry to mirror
      const entry = await tx.journalEntry.findFirst({ where: { sourceType: 'DEPRECIATION_RUN', sourceId: id, sourceEvent: 'depreciation-run.posted', status: { in: ['POSTED', 'REVERSED'] } }, select: { id: true } });
      if (!entry) throw accountingErrors.runNotPosted();
      // an asset that left the books after this run used its lines in the entry of its disposal
      if (run.lines.some((line) => line.asset.status === 'DISPOSED' || line.asset.status === 'SOLD')) throw accountingErrors.assetAlreadyDisposed();
      const reactivated: string[] = [];
      for (const line of run.lines) {
        if (fixedAssetMachine.can(line.asset.status, 'reactivate')) {
          await tx.fixedAsset.update({ where: { id: line.asset.id }, data: { status: fixedAssetMachine.next(line.asset.status, 'reactivate') } });
          reactivated.push(line.asset.id);
        }
      }
      const to = depreciationRunMachine.next(run.status, 'cancel');
      await tx.depreciationRun.update({ where: { id }, data: { status: to, cancelReason: reason, cancelledAt: new Date(), cancelledById: userId } });
      await this.outbox.publish(
        'depreciation-run.cancelled',
        { runId: id, period: run.period, reason, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `depreciation-run.cancelled:${id}` },
      );
      await this.audit.log({ action: 'accounting.depreciation-run.cancel', entity: 'DepreciationRun', entityId: id, before: { status: run.status }, after: { status: to, period: run.period, reason, assetIds: run.lines.map((line) => line.assetId), reactivated } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.row(id);
  }

  /** The preview of a month and the reason it cannot be posted, read with the client of the caller (a transaction under the lock when posting). */
  private async evaluate(db: Db, period: string, checkClosed = true): Promise<{ preview: ReturnType<typeof depreciationPreview>; blocked: string | null }> {
    const [rows, posted, previous, month] = await Promise.all([
      db.fixedAsset.findMany({ where: { category: { depreciable: true } }, include: ASSET_WITH_LINES }),
      db.depreciationRun.findFirst({ where: { period, status: 'POSTED' }, select: { id: true } }),
      db.depreciationRun.findFirst({ where: { period: addMonths(period, -1), status: 'POSTED' }, select: { id: true } }),
      db.accountingPeriod.findFirst({ where: { period }, select: { status: true } }),
    ]);
    const assets = rows.map(toDepreciable);
    const preview = depreciationPreview(
      assets.filter((asset) => asset.status === 'ACTIVE'),
      period,
    );
    let blocked: string | null = null;
    if (posted) blocked = 'RUN_ALREADY_POSTED';
    else if (!periodReachedLastDay(period, laPazToday(new Date()))) blocked = 'DEPRECIATION_MONTH_NOT_ENDED';
    else if (!previous && assets.some((asset) => needsDepreciation(asset, addMonths(period, -1)))) blocked = 'PREVIOUS_RUN_MISSING';
    else if (checkClosed && month && month.status !== 'OPEN') blocked = 'ACCOUNTING_PERIOD_CLOSED';
    else if (preview.lines.length === 0) blocked = 'NOTHING_TO_DEPRECIATE';
    return { preview, blocked };
  }

  private async row(id: string): Promise<DepreciationRunRow> {
    const rows = (await this.list()).rows;
    const row = rows.find((item) => item.id === id);
    if (row) return row;
    // older than the page the list returns: read it alone
    const run = await this.prisma.tenant.depreciationRun.findFirst({ where: { id } });
    if (!run) throw accountingErrors.runNotFound();
    return { id: run.id, period: run.period, status: run.status, total: run.total.toFixed(2), assetCount: run.assetCount, entry: null, cancelReason: run.cancelReason, createdAt: run.createdAt.toISOString(), canCancel: false };
  }

  private currentPeriod(): string {
    return laPazToday(new Date()).slice(0, 7);
  }

  /** A real month that is not in the future: the run of the current month is allowed, so the month can be closed as soon as it ends. */
  private checkPeriod(period: string): void {
    if (!isPeriod(period) || period > this.currentPeriod()) throw accountingErrors.runPeriodInvalid();
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.runNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.runNotFound();
    return id;
  }
}
