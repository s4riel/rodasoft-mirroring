import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ASSET_PAGE_SIZE_DEFAULT,
  Decimal,
  FIXED_ASSET_SERIES,
  addMonths,
  assetCard,
  depreciationStartPeriod,
  disposalResult,
  firstUnpostedPeriod,
  fixedAssetMachine,
  formatEntryNumber,
  inBob,
  laPazToday,
  periodOfDay,
  validateDisposal,
  validateFixedAsset,
  type AssetDisposalRequest,
  type AssetHistoryRow,
  type FixedAssetDetail,
  type FixedAssetFormContext,
  type FixedAssetRow,
  type FixedAssetsResponse,
  type FixedAssetUpdateRequest,
  type FixedAssetWriteRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { nextSeriesNumber } from '../../sales/document-sequence';
import { asClient } from '../../purchasing/purchasing-transaction';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { AssetCategoriesService } from './asset-categories.service';
import type { FixedAssetsQueryDto } from './fixed-assets.dto';
import { ASSET_WITH_LINES, dayText, ledgerRef, lockDepreciation, requirePostableAccount, toDepreciable, WRITE_OPTIONS, type AssetWithLines } from './fixed-assets.shared';

const ROW_INCLUDE = { category: { select: { id: true, name: true } }, branch: { select: { id: true, name: true } } } satisfies Prisma.FixedAssetInclude;

/**
 * Fixed assets (HU-CON-29, HU-CON-30): the register with its card, and the disposal or sale. An asset created from a purchase invoice or against a counter
 * account posts its reclassification entry through the outbox (`fixed-asset.registered`); one that was already in the opening balance posts nothing. The
 * monthly depreciation lives in `DepreciationRunsService`; both take the same company lock so a run and a disposal never interleave.
 */
/** What a purchase invoice cost in bolivianos net of the VAT credit: the value that can be put into assets. */
function invoiceNetValue(invoice: { currency: 'BOB' | 'USD'; exchangeRate: { toFixed(n: number): string }; total: { toFixed(n: number): string }; withVatCredit: boolean; vatCredit: { toFixed(n: number): string } }): Decimal {
  const rate = invoice.exchangeRate.toFixed(4);
  const total = inBob(invoice.total.toFixed(2), invoice.currency, rate);
  const vat = invoice.withVatCredit ? inBob(invoice.vatCredit.toFixed(2), invoice.currency, rate) : Decimal.zero();
  return total.sub(vat);
}

@Injectable()
export class FixedAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly guard: AccountingPeriodGuard,
    private readonly categories: AssetCategoriesService,
  ) {}

  async formContext(): Promise<FixedAssetFormContext> {
    const companyId = this.requireCompany();
    const [categories, branches, costCenters, members, invoices] = await Promise.all([
      this.categories.list(false),
      this.prisma.tenant.branch.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.tenant.costCenter.findMany({ where: { status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, branchId: true } }),
      this.prisma.membership.findMany({ where: { companyId, status: 'ACTIVE' }, select: { user: { select: { id: true, name: true } } } }),
      this.prisma.tenant.purchaseInvoice.findMany({
        where: { status: 'REGISTERED' },
        orderBy: { date: 'desc' },
        take: 200,
        select: { id: true, invoiceNumber: true, date: true, currency: true, exchangeRate: true, total: true, withVatCredit: true, vatCredit: true, supplier: { select: { name: true } } },
      }),
    ]);
    return {
      categories: categories.items,
      branches: branches.map((branch) => ({ id: branch.id, name: branch.name, costCenterId: costCenters.find((center) => center.branchId === branch.id)?.id ?? null })),
      costCenters: costCenters.map((center) => ({ id: center.id, code: center.code, name: center.name })),
      users: members.map((member) => member.user).sort((a, b) => a.name.localeCompare(b.name)),
      purchaseInvoices: invoices.map((invoice) => {
        return { id: invoice.id, number: invoice.invoiceNumber, supplierName: invoice.supplier.name, date: dayText(invoice.date), netValue: invoiceNetValue(invoice).toString() };
      }),
      accountOptions: categories.accountOptions,
    };
  }

  async list(query: FixedAssetsQueryDto): Promise<FixedAssetsResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? ASSET_PAGE_SIZE_DEFAULT;
    const text = query.q?.trim();
    const where: Prisma.FixedAssetWhereInput = {
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { number: { contains: text, mode: 'insensitive' } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.tenant.fixedAsset.count({ where }),
      this.prisma.tenant.fixedAsset.findMany({ where, orderBy: { number: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include: ROW_INCLUDE }),
    ]);
    const sums = rows.length > 0 ? await this.prisma.tenant.depreciationRunLine.groupBy({ by: ['assetId'], where: { assetId: { in: rows.map((row) => row.id) }, run: { status: 'POSTED' } }, _sum: { amount: true } }) : [];
    const posted = new Map(sums.map((sum) => [sum.assetId, sum._sum.amount?.toFixed(2) ?? '0.00']));
    return { rows: rows.map((row) => toRow(row, Decimal.of(row.accumulatedAtStart.toFixed(2)).add(Decimal.of(posted.get(row.id) ?? '0.00')))), total, page, pageSize };
  }

  async create(input: FixedAssetWriteRequest): Promise<FixedAssetDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const today = laPazToday(new Date());
    if (!isRealDay(input.acquisitionDate) || input.acquisitionDate > today) throw accountingErrors.assetInvalid('DATE_INVALID');
    if (input.accumulatedAsOf && (!isRealDay(input.accumulatedAsOf) || input.accumulatedAsOf > today || input.accumulatedAsOf < input.acquisitionDate)) throw accountingErrors.assetInvalid('DATE_INVALID');
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      await lockDepreciation(tx, companyId);
      const category = await tx.assetCategory.findFirst({ where: { id: input.categoryId } });
      if (!category) throw accountingErrors.assetCategoryNotFound();
      if (category.status !== 'ACTIVE') throw accountingErrors.assetCategoryInactive();
      const error = validateFixedAsset({ ...input, depreciable: category.depreciable })[0];
      if (error) throw accountingErrors.assetInvalid(error);
      const branch = await tx.branch.findFirst({ where: { id: input.branchId }, select: { id: true } });
      if (!branch) throw accountingErrors.branchNotFound();
      const center = input.costCenterId
        ? await tx.costCenter.findFirst({ where: { id: input.costCenterId, status: 'ACTIVE' }, select: { id: true } })
        : await tx.costCenter.findFirst({ where: { branchId: input.branchId, status: 'ACTIVE' }, select: { id: true } });
      if (input.costCenterId && !center) throw accountingErrors.costCenterNotFound();
      if (input.responsibleUserId && (await this.prisma.membership.count({ where: { companyId, userId: input.responsibleUserId, status: 'ACTIVE' } })) === 0) throw accountingErrors.assetInvalid('RESPONSIBLE_NOT_FOUND');

      let invoiceId: string | null = null;
      if (input.acquisitionSource === 'PURCHASE_INVOICE' && input.purchaseInvoiceId) {
        const invoice = await tx.purchaseInvoice.findFirst({ where: { id: input.purchaseInvoiceId }, select: { id: true, status: true, currency: true, exchangeRate: true, total: true, withVatCredit: true, vatCredit: true } });
        if (!invoice || invoice.status !== 'REGISTERED') throw accountingErrors.purchaseInvoiceNotRegistered();
        // the assets taken from one invoice cannot add up to more than what the invoice cost net of the VAT credit
        const taken = await tx.fixedAsset.aggregate({ where: { purchaseInvoiceId: invoice.id }, _sum: { acquisitionValue: true } });
        const used = Decimal.of(taken._sum.acquisitionValue?.toFixed(2) ?? '0.00');
        if (used.add(Decimal.of(input.acquisitionValue)).cmp(invoiceNetValue(invoice)) > 0) throw accountingErrors.purchaseInvoiceValueExceeded();
        invoiceId = invoice.id;
      }
      let counterAccountId: string | null = null;
      if (input.acquisitionSource === 'OTHER' && input.counterAccountId) counterAccountId = (await requirePostableAccount(tx, input.counterAccountId)).id;

      const existing = input.acquisitionSource === 'EXISTING';
      // a depreciation run needs the first month to depreciate: the month after the acquisition, or after the day the opening depreciation covers
      const startPeriod = depreciationStartPeriod(existing && input.accumulatedAsOf ? input.accumulatedAsOf : input.acquisitionDate);
      // a month that already has its run cannot be depreciated again: an asset that would start in it would never catch up
      if (category.depreciable) {
        const latest = await tx.depreciationRun.findFirst({ where: { status: 'POSTED' }, orderBy: { period: 'desc' }, select: { period: true } });
        if (latest && startPeriod <= latest.period) throw accountingErrors.assetInvalid('DEPRECIATION_PERIOD_CLOSED');
      }
      if (!existing) await this.guard.assertOpen(tx, companyId, periodOfDay(input.acquisitionDate));

      const value = Decimal.of(input.acquisitionValue);
      const residual = Decimal.of(input.residualValue || '0');
      const accumulated = existing ? Decimal.of(input.accumulatedAtStart || '0') : Decimal.zero();
      const number = await nextSeriesNumber(tx, companyId, FIXED_ASSET_SERIES);
      const done = category.depreciable && !value.sub(residual).isZero() && accumulated.cmp(value.sub(residual)) >= 0;
      const asset = await tx.fixedAsset.create({
        select: { id: true },
        data: {
          companyId,
          number,
          name: input.name,
          description: input.description ?? null,
          categoryId: category.id,
          branchId: branch.id,
          costCenterId: center?.id ?? null,
          responsibleUserId: input.responsibleUserId ?? null,
          responsibleName: input.responsibleUserId ? null : (input.responsibleName ?? null),
          acquisitionSource: input.acquisitionSource,
          acquisitionDate: new Date(`${input.acquisitionDate}T00:00:00Z`),
          acquisitionValue: value.toString(),
          residualValue: residual.toString(),
          purchaseInvoiceId: invoiceId,
          counterAccountId,
          accumulatedAtStart: accumulated.toString(),
          depreciationStartPeriod: startPeriod,
          status: done ? fixedAssetMachine.next('ACTIVE', 'fullyDepreciate') : 'ACTIVE',
          createdById: userId,
        },
      });
      if (!existing) {
        await this.outbox.publish(
          'fixed-asset.registered',
          { assetId: asset.id, number, source: input.acquisitionSource, value: value.toString(), userId },
          { tx: asClient(tx), companyId, idempotencyKey: `fixed-asset.registered:${asset.id}` },
        );
      }
      await this.audit.log(
        { action: 'accounting.fixed-asset.create', entity: 'FixedAsset', entityId: asset.id, after: { number, name: input.name, categoryId: category.id, source: input.acquisitionSource, value: value.toString(), startPeriod } },
        asClient(tx),
      );
      return asset.id;
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async update(id: string, input: FixedAssetUpdateRequest): Promise<FixedAssetDetail> {
    if (!input.expectedUpdatedAt) throw accountingErrors.expectedVersionRequired();
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      // serialized with the runs and disposals; the worker still reads the cost center when it books an entry (documented limit)
      await lockDepreciation(tx, companyId);
      await tx.$queryRaw`SELECT id FROM fixed_assets WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.fixedAsset.findFirst({ where: { id } });
      if (!current) throw accountingErrors.assetNotFound();
      if (current.status === 'DISPOSED' || current.status === 'SOLD') throw accountingErrors.assetAlreadyDisposed();
      if (current.updatedAt.getTime() !== new Date(input.expectedUpdatedAt as string).getTime()) throw accountingErrors.assetModified();
      if (input.name !== undefined && input.name.trim() === '') throw accountingErrors.assetInvalid('NAME_REQUIRED');
      const branchId = input.branchId ?? current.branchId;
      if (input.branchId && !(await tx.branch.findFirst({ where: { id: input.branchId }, select: { id: true } }))) throw accountingErrors.branchNotFound();
      if (input.costCenterId && !(await tx.costCenter.findFirst({ where: { id: input.costCenterId, status: 'ACTIVE' }, select: { id: true } }))) throw accountingErrors.costCenterNotFound();
      const responsibleUserId = input.responsibleUserId === undefined ? current.responsibleUserId : input.responsibleUserId;
      if (input.responsibleUserId && (await this.prisma.membership.count({ where: { companyId, userId: input.responsibleUserId, status: 'ACTIVE' } })) === 0) throw accountingErrors.assetInvalid('RESPONSIBLE_NOT_FOUND');
      const responsibleName = responsibleUserId ? null : input.responsibleName === undefined ? current.responsibleName : input.responsibleName;
      if (!responsibleUserId && !responsibleName) throw accountingErrors.assetInvalid('RESPONSIBLE_REQUIRED');
      await tx.fixedAsset.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          branchId,
          ...(input.costCenterId !== undefined ? { costCenterId: input.costCenterId } : {}),
          responsibleUserId,
          responsibleName,
        },
      });
      await this.audit.log({ action: 'accounting.fixed-asset.update', entity: 'FixedAsset', entityId: id, before: { name: current.name, branchId: current.branchId }, after: { name: input.name ?? current.name, branchId } }, asClient(tx));
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async detail(id: string): Promise<FixedAssetDetail> {
    const row = await this.prisma.tenant.fixedAsset.findFirst({
      where: { id },
      include: {
        ...ASSET_WITH_LINES,
        branch: { select: { id: true, name: true } },
        costCenter: { select: { id: true, name: true } },
        purchaseInvoice: { select: { id: true, invoiceNumber: true } },
        counterAccount: { select: { id: true, code: true, name: true } },
        disposalAccount: { select: { id: true, code: true, name: true } },
        runLines: { where: { run: { status: 'POSTED' } }, orderBy: { run: { period: 'asc' } }, select: { amount: true, accumulatedAfter: true, bookValueAfter: true, runId: true, run: { select: { period: true } } } },
      },
    });
    if (!row) throw accountingErrors.assetNotFound();
    const asset = row as unknown as AssetWithLines;
    const card = assetCard(toDepreciable(asset));
    const sourceIds = [row.id, ...row.runLines.map((line) => line.runId)];
    const [entries, responsible, creator] = await Promise.all([
      this.prisma.tenant.journalEntry.findMany({
        where: { sourceType: { in: ['FIXED_ASSET', 'DEPRECIATION_RUN'] }, sourceId: { in: sourceIds }, sourceEvent: { in: ['fixed-asset.registered', 'fixed-asset.disposed', 'depreciation-run.posted'] }, status: { in: ['POSTED', 'REVERSED'] } },
        select: { id: true, type: true, number: true, sourceId: true, sourceEvent: true, fiscalYear: { select: { year: true } } },
      }),
      row.responsibleUserId ? this.prisma.user.findFirst({ where: { id: row.responsibleUserId }, select: { id: true, name: true } }) : null,
      this.prisma.user.findFirst({ where: { id: row.createdById }, select: { name: true } }),
    ]);
    const entryRef = (sourceId: string, event: string) => {
      const entry = entries.find((item) => item.sourceId === sourceId && item.sourceEvent === event);
      return entry && entry.number !== null && entry.fiscalYear ? { id: entry.id, number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) } : null;
    };
    const history: AssetHistoryRow[] = row.runLines.map((line) => ({ runId: line.runId, period: line.run.period, amount: line.amount.toFixed(2), accumulatedAfter: line.accumulatedAfter.toFixed(2), bookValueAfter: line.bookValueAfter.toFixed(2), entry: entryRef(line.runId, 'depreciation-run.posted') }));
    const left = row.status === 'DISPOSED' || row.status === 'SOLD';
    const result = left && row.disposedAt ? disposalResult(row.acquisitionValue.toFixed(2), card.accumulated, row.salePrice?.toFixed(2) ?? '0.00') : null;
    return {
      ...toRow(row, Decimal.of(card.accumulated)),
      description: row.description,
      categoryRate: row.category.ratePercent.toFixed(2),
      costCenter: row.costCenter,
      responsibleUser: responsible,
      responsibleName: row.responsibleName,
      acquisitionSource: row.acquisitionSource,
      residualValue: row.residualValue.toFixed(2),
      accumulatedAtStart: row.accumulatedAtStart.toFixed(2),
      depreciationStartPeriod: row.depreciationStartPeriod,
      purchaseInvoice: row.purchaseInvoice ? { id: row.purchaseInvoice.id, number: row.purchaseInvoice.invoiceNumber } : null,
      counterAccount: ledgerRef(row.counterAccount),
      acquisitionEntry: entryRef(row.id, 'fixed-asset.registered'),
      remaining: card.remaining,
      history,
      schedule: card.schedule,
      disposal:
        left && row.disposedAt
          ? { kind: row.status === 'SOLD' ? 'SALE' : 'DISPOSAL', date: dayText(row.disposedAt), reason: row.disposalReason ?? '', price: row.salePrice?.toFixed(2) ?? null, result: result?.toString() ?? null, counterAccount: ledgerRef(row.disposalAccount), entry: entryRef(row.id, 'fixed-asset.disposed') }
          : null,
      disposeBlocked: left ? 'ASSET_ALREADY_DISPOSED' : null,
      createdBy: creator?.name ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Writes the asset off the books (baja) or sells it: the depreciation must be posted up to the month before, and the worker books the entry with its gain or loss. */
  async dispose(id: string, input: AssetDisposalRequest): Promise<FixedAssetDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!isRealDay(input.date) || input.date > laPazToday(new Date())) throw accountingErrors.assetInvalid('DATE_INVALID');
    await this.prisma.tenant.$transaction(async (tx) => {
      // lock order: the depreciation of the company, then the asset, then the accounting month
      await lockDepreciation(tx, companyId);
      await tx.$queryRaw`SELECT id FROM fixed_assets WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.fixedAsset.findFirst({ where: { id }, include: ASSET_WITH_LINES });
      if (!row) throw accountingErrors.assetNotFound();
      const event = input.kind === 'SALE' ? 'sell' : 'dispose';
      if (!fixedAssetMachine.can(row.status, event)) throw accountingErrors.assetAlreadyDisposed();
      const error = validateDisposal({ kind: input.kind, date: input.date, reason: input.reason, price: input.price, counterAccountId: input.counterAccountId, acquisitionDate: dayText(row.acquisitionDate), accumulatedAsOf: row.acquisitionSource === 'EXISTING' ? `${row.depreciationStartPeriod}-01` : null })[0];
      if (error) throw accountingErrors.assetInvalid(error);
      if (input.kind === 'SALE' && input.counterAccountId) await requirePostableAccount(tx, input.counterAccountId);
      await this.guard.assertOpen(tx, companyId, periodOfDay(input.date));

      const asset = toDepreciable(row);
      const disposalPeriod = periodOfDay(input.date);
      const pending = firstUnpostedPeriod(asset, addMonths(disposalPeriod, -1));
      if (pending) throw accountingErrors.depreciationPending(pending);
      // a run of the disposal month or later that already depreciated the asset would count a month it no longer had
      if (asset.posted.some((line) => line.period >= disposalPeriod)) throw accountingErrors.depreciationAlreadyPosted(disposalPeriod);

      const accumulated = assetCard(asset).accumulated;
      const price = input.kind === 'SALE' ? Decimal.of((input.price as string).trim()).toString() : '0.00';
      const to = fixedAssetMachine.next(row.status, event);
      await tx.fixedAsset.update({
        where: { id },
        data: {
          status: to,
          disposedAt: new Date(`${input.date}T00:00:00Z`),
          disposalReason: input.reason.trim(),
          disposedById: userId,
          salePrice: input.kind === 'SALE' ? price : null,
          disposalCounterAccountId: input.kind === 'SALE' ? (input.counterAccountId ?? null) : null,
        },
      });
      await this.outbox.publish(
        'fixed-asset.disposed',
        { assetId: id, number: row.number, kind: input.kind, accumulated, price, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `fixed-asset.disposed:${id}` },
      );
      await this.audit.log(
        { action: 'accounting.fixed-asset.dispose', entity: 'FixedAsset', entityId: id, before: { status: row.status }, after: { status: to, kind: input.kind, date: input.date, price, accumulated, reason: input.reason.trim() } },
        asClient(tx),
      );
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.assetNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.assetNotFound();
    return id;
  }
}

function toRow(row: Prisma.FixedAssetGetPayload<{ include: typeof ROW_INCLUDE }>, accumulated: Decimal): FixedAssetRow {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    category: row.category,
    branch: row.branch,
    status: row.status,
    acquisitionDate: dayText(row.acquisitionDate),
    acquisitionValue: row.acquisitionValue.toFixed(2),
    accumulated: accumulated.toString(),
    bookValue: Decimal.of(row.acquisitionValue.toFixed(2)).sub(accumulated).toString(),
  };
}
