import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Decimal, type AssetCategoriesResponse, type AssetCategoryRow, type AssetCategoryWriteRequest, type LedgerAccountRef } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { isUniqueViolation } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { ledgerRef, lockDepreciation, requirePostableAccount, WRITE_OPTIONS } from './fixed-assets.shared';

const ACCOUNT = { select: { id: true, code: true, name: true } } as const;
const INCLUDE = { assetAccount: ACCOUNT, accumulatedAccount: ACCOUNT, expenseAccount: ACCOUNT, _count: { select: { assets: true } } } satisfies Prisma.AssetCategoryInclude;
type CategoryRecord = Prisma.AssetCategoryGetPayload<{ include: typeof INCLUDE }>;

export function toCategoryRow(row: CategoryRecord): AssetCategoryRow {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    usefulLifeYears: row.usefulLifeYears,
    ratePercent: row.ratePercent.toFixed(2),
    depreciable: row.depreciable,
    assetAccount: ledgerRef(row.assetAccount) as LedgerAccountRef,
    accumulatedAccount: ledgerRef(row.accumulatedAccount),
    expenseAccount: ledgerRef(row.expenseAccount),
    status: row.status,
    assetCount: row._count.assets,
  };
}

/**
 * Asset categories (HU-CON-29): the DS 24051 life and rate, and the three ledger accounts their assets are booked on. The rate and the life can change at any time
 * (they apply to the months that are still to be depreciated); the accounts are frozen once the category has assets, because their entries already used them.
 */
@Injectable()
export class AssetCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(includeInactive = false): Promise<AssetCategoriesResponse> {
    const [rows, accounts] = await Promise.all([
      this.prisma.tenant.assetCategory.findMany({ where: includeInactive ? {} : { status: 'ACTIVE' }, include: INCLUDE, orderBy: [{ status: 'asc' }, { name: 'asc' }] }),
      this.prisma.tenant.account.findMany({ where: { isPostable: true, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } }),
    ]);
    return { items: rows.map(toCategoryRow), accountOptions: accounts };
  }

  async detail(id: string): Promise<AssetCategoryRow> {
    const row = await this.prisma.tenant.assetCategory.findFirst({ where: { id }, include: INCLUDE });
    if (!row) throw accountingErrors.assetCategoryNotFound();
    return toCategoryRow(row);
  }

  async create(input: AssetCategoryWriteRequest): Promise<AssetCategoryRow> {
    const companyId = this.requireCompany();
    if (!input.code) throw accountingErrors.assetInvalid('CODE_REQUIRED');
    const code = input.code;
    const id = await this.prisma.tenant
      .$transaction(async (tx) => {
        await this.checkAccounts(tx, input);
        const created = await tx.assetCategory.create({
          select: { id: true },
          data: {
            companyId,
            code,
            name: input.name,
            usefulLifeYears: input.depreciable ? input.usefulLifeYears : null,
            ratePercent: input.depreciable ? Decimal.of(input.ratePercent).toString() : '0.00',
            depreciable: input.depreciable,
            assetAccountId: input.assetAccountId,
            accumulatedAccountId: input.depreciable ? (input.accumulatedAccountId ?? null) : null,
            expenseAccountId: input.depreciable ? (input.expenseAccountId ?? null) : null,
          },
        });
        await this.audit.log({ action: 'accounting.asset-category.create', entity: 'AssetCategory', entityId: created.id, after: { code, name: input.name, ratePercent: input.ratePercent } }, tx as unknown as Prisma.TransactionClient);
        return created.id;
      }, WRITE_OPTIONS)
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw accountingErrors.assetCategoryCodeTaken();
        throw error;
      });
    return this.detail(id);
  }

  async update(id: string, input: AssetCategoryWriteRequest): Promise<AssetCategoryRow> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      // a rate or an account that changes while a run is computed or an asset registered would split the books
      await lockDepreciation(tx, companyId);
      await tx.$queryRaw`SELECT id FROM asset_categories WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.assetCategory.findFirst({ where: { id }, include: INCLUDE });
      if (!current) throw accountingErrors.assetCategoryNotFound();
      await this.checkAccounts(tx, input);
      if (current._count.assets > 0) {
        const expense = input.depreciable ? (input.expenseAccountId ?? null) : null;
        const accumulated = input.depreciable ? (input.accumulatedAccountId ?? null) : null;
        const changed = current.assetAccountId !== input.assetAccountId || current.accumulatedAccountId !== accumulated || current.expenseAccountId !== expense || current.depreciable !== input.depreciable;
        if (changed) throw accountingErrors.assetCategoryHasAssets();
        // past months are judged with the rate: it is frozen once a run depreciated an asset of the category
        const rateChanged = !current.ratePercent.equals(Decimal.of(input.ratePercent).toString()) || current.usefulLifeYears !== (input.usefulLifeYears ?? null);
        if (rateChanged && (await tx.depreciationRunLine.count({ where: { asset: { categoryId: id }, run: { status: 'POSTED' } } })) > 0) throw accountingErrors.assetCategoryRateLocked();
      }
      await tx.assetCategory.update({
        where: { id },
        data: {
          name: input.name,
          usefulLifeYears: input.depreciable ? input.usefulLifeYears : null,
          ratePercent: input.depreciable ? Decimal.of(input.ratePercent).toString() : '0.00',
          depreciable: input.depreciable,
          assetAccountId: input.assetAccountId,
          accumulatedAccountId: input.depreciable ? (input.accumulatedAccountId ?? null) : null,
          expenseAccountId: input.depreciable ? (input.expenseAccountId ?? null) : null,
          ...(input.status ? { status: input.status } : {}),
        },
      });
      await this.audit.log(
        {
          action: 'accounting.asset-category.update',
          entity: 'AssetCategory',
          entityId: id,
          before: { name: current.name, ratePercent: current.ratePercent.toFixed(2), usefulLifeYears: current.usefulLifeYears, status: current.status },
          after: { name: input.name, ratePercent: input.ratePercent, usefulLifeYears: input.usefulLifeYears, status: input.status ?? current.status },
        },
        tx as unknown as Prisma.TransactionClient,
      );
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  /** A depreciable category needs its accumulated depreciation account and a rate; every account must accept entries. */
  private async checkAccounts(tx: Pick<PrismaService['tenant'], 'account'>, input: AssetCategoryWriteRequest): Promise<void> {
    if (input.depreciable) {
      if (!input.accumulatedAccountId) throw accountingErrors.assetInvalid('ACCUMULATED_ACCOUNT_REQUIRED');
      const rate = Decimal.of(input.ratePercent);
      if (rate.isZero() || rate.cmp(Decimal.of('100')) > 0 || !input.usefulLifeYears) throw accountingErrors.assetInvalid('RATE_INVALID');
    }
    for (const accountId of [input.assetAccountId, input.depreciable ? input.accumulatedAccountId : null, input.depreciable ? input.expenseAccountId : null]) {
      if (accountId) await requirePostableAccount(tx, accountId);
    }
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.assetCategoryNotFound();
    return id;
  }
}
