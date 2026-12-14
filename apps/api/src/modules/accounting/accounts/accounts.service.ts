import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACCOUNT_MAX_LEVELS,
  accountNature,
  accountTypeOfRoot,
  compareAccountCodes,
  formatCodeMask,
  parentCodeOf,
  validateAccountCode,
  type AccountItem,
  type AccountListQuery,
  accountsViolatingMask,
  type AccountingChartInfo,
  type SaveAccountInput,
  type UpdateAccountInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { isUniqueViolation } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';

type AccountRow = Prisma.AccountGetPayload<object>;

const audited = (row: AccountRow) => ({
  code: row.code,
  name: row.name,
  type: row.type,
  nature: row.nature,
  currency: row.currency,
  requiresParty: row.requiresParty,
  requiresCostCenter: row.requiresCostCenter,
  cashFlowClass: row.cashFlowClass,
  statementSection: row.statementSection,
  status: row.status,
});

/**
 * The chart of accounts (HU-CON-01): a tree of up to 5 levels whose code carries the hierarchy. Only leaves accept entries (`isPostable`);
 * the parent row is locked while a child is added so two concurrent creates cannot both turn it into a parent and a leaf.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private companyId(): string {
    return this.cls.get('companyId') ?? '';
  }

  /** The mask of the codes and whether an import may still replace the chart. */
  async info(): Promise<AccountingChartInfo> {
    const codeMask = await this.settings.get('accounting.accountCodeMask');
    const accounts = await this.prisma.tenant.account.findMany({ select: { id: true, code: true, parentId: true } });
    return { codeMask, maskHint: formatCodeMask(codeMask), importLocked: await this.hasPostedEntries(), maskConflicts: accountsViolatingMask(accounts, codeMask).length };
  }

  /** The company has posted entries: from then on the chart can only grow. */
  async hasPostedEntries(db: Pick<TenantTransaction, 'journalEntry'> = this.prisma.tenant): Promise<boolean> {
    return (await db.journalEntry.count({ where: { status: { in: ['POSTED', 'REVERSED'] } } })) > 0;
  }

  async list(query: AccountListQuery): Promise<AccountItem[]> {
    const all = await this.prisma.tenant.account.findMany({ orderBy: { code: 'asc' } });
    const [parents, used] = await Promise.all([
      this.prisma.tenant.account.groupBy({ by: ['parentId'], _count: { _all: true }, where: { parentId: { not: null } } }),
      this.prisma.tenant.journalLine.groupBy({ by: ['accountId'], _count: { _all: true } }),
    ]);
    const childCount = new Map(parents.map((row) => [row.parentId as string, row._count._all]));
    const withMovements = new Set(used.map((row) => row.accountId));

    const text = query.q?.trim().toLowerCase() ?? '';
    const filtered = text !== '' || query.status !== undefined || query.postable !== undefined;
    const matches = (row: AccountRow) =>
      (text === '' || row.code.includes(text) || row.name.toLowerCase().includes(text)) &&
      (query.status === undefined || row.status === query.status) &&
      (query.postable === undefined || row.isPostable === query.postable);

    const matched = new Set(all.filter(matches).map((row) => row.code));
    // the ancestors of a match stay so the tree can still be drawn
    const keep = new Set<string>(matched);
    for (const code of matched) for (let parent = parentCodeOf(code); parent; parent = parentCodeOf(parent)) keep.add(parent);

    return all
      .filter((row) => !filtered || keep.has(row.code))
      .sort((a, b) => compareAccountCodes(a.code, b.code))
      .map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        level: row.level,
        parentId: row.parentId,
        type: row.type,
        nature: row.nature,
        isPostable: row.isPostable,
        currency: row.currency,
        requiresParty: row.requiresParty,
        requiresCostCenter: row.requiresCostCenter,
        cashFlowClass: row.cashFlowClass,
        statementSection: row.statementSection,
        status: row.status,
        hasMovements: withMovements.has(row.id),
        childCount: childCount.get(row.id) ?? 0,
        matched: !filtered || matched.has(row.code),
        updatedAt: row.updatedAt.toISOString(),
      }));
  }

  async get(id: string): Promise<AccountItem> {
    const row = await this.prisma.tenant.account.findFirst({ where: { id } });
    if (!row) throw accountingErrors.accountNotFound();
    const [childCount, movements] = await Promise.all([
      this.prisma.tenant.account.count({ where: { parentId: id } }),
      this.prisma.tenant.journalLine.count({ where: { accountId: id } }),
    ]);
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      level: row.level,
      parentId: row.parentId,
      type: row.type,
      nature: row.nature,
      isPostable: row.isPostable,
      currency: row.currency,
      requiresParty: row.requiresParty,
      requiresCostCenter: row.requiresCostCenter,
      cashFlowClass: row.cashFlowClass,
      statementSection: row.statementSection,
      status: row.status,
      hasMovements: movements > 0,
      childCount,
      matched: true,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async create(input: SaveAccountInput): Promise<AccountItem> {
    const mask = await this.settings.get('accounting.accountCodeMask');
    try {
      const id = await this.prisma.tenant.$transaction(async (tx) => {
        let parent: AccountRow | null = null;
        if (input.parentId) {
          parent = await this.lock(tx, input.parentId, accountingErrors.accountParentNotFound);
          if (parent.status !== 'ACTIVE') throw accountingErrors.accountParentInactive();
          if ((await tx.journalLine.count({ where: { accountId: parent.id } })) > 0) throw accountingErrors.accountHasMovements();
          // a mapped account must stay a leaf: a parent never takes entries
          const mapped = await tx.accountMapping.findMany({ where: { accountId: parent.id }, select: { role: true } });
          if (mapped.length > 0) throw accountingErrors.accountInUseByMapping(mapped.map((row) => row.role));
        }
        const checked = validateAccountCode(input.code, parent?.code ?? null, mask);
        if (!checked.ok) throw checked.error === 'ACCOUNT_LEVEL_EXCEEDED' ? accountingErrors.accountLevelExceeded(Math.min(mask.length, ACCOUNT_MAX_LEVELS)) : accountingErrors.accountCodeInvalid(formatCodeMask(mask));
        const type = parent ? parent.type : accountTypeOfRoot(input.code);
        if (!type) throw accountingErrors.accountCodeInvalid(formatCodeMask(mask));
        if (input.type && input.type !== type) throw accountingErrors.accountTypeMismatch();
        const row = await tx.account.create({
          data: {
            companyId: this.companyId(),
            code: input.code,
            name: input.name.trim(),
            level: checked.level,
            parentId: parent?.id ?? null,
            type,
            nature: input.nature ?? accountNature(type),
            isPostable: true,
            currency: input.currency ?? 'BOB',
            requiresParty: input.requiresParty ?? false,
            requiresCostCenter: input.requiresCostCenter ?? false,
            cashFlowClass: input.cashFlowClass ?? null,
            statementSection: input.statementSection ?? null,
          },
        });
        // a parent never takes entries: its movements would escape the roll-up of its children
        if (parent?.isPostable) await tx.account.update({ where: { id: parent.id }, data: { isPostable: false } });
        await this.audit.log({ action: 'accounting.account.create', entity: 'Account', entityId: row.id, after: audited(row) }, tx as unknown as Prisma.TransactionClient);
        return row.id;
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw accountingErrors.accountCodeTaken(input.code);
      throw error;
    }
  }

  async update(id: string, input: UpdateAccountInput): Promise<AccountItem> {
    if (!input.expectedUpdatedAt) throw accountingErrors.expectedVersionRequired();
    const mask = await this.settings.get('accounting.accountCodeMask');
    try {
      await this.prisma.tenant.$transaction(async (tx) => {
        const current = await this.lock(tx, id, accountingErrors.accountNotFound);
        if (new Date(input.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw accountingErrors.staleUpdate();
        const movements = (await tx.journalLine.count({ where: { accountId: id } })) > 0;
        const children = await tx.account.count({ where: { parentId: id } });

        const data: Prisma.AccountUncheckedUpdateInput = {};
        let type = current.type;
        if (input.code !== undefined && input.code !== current.code) {
          if (movements) throw accountingErrors.accountHasMovements();
          if (children > 0) throw accountingErrors.accountHasChildren();
          const parent = current.parentId ? await tx.account.findFirst({ where: { id: current.parentId } }) : null;
          const checked = validateAccountCode(input.code, parent?.code ?? null, mask);
          if (!checked.ok) throw checked.error === 'ACCOUNT_LEVEL_EXCEEDED' ? accountingErrors.accountLevelExceeded(mask.length) : accountingErrors.accountCodeInvalid(formatCodeMask(mask));
          data.code = input.code;
          // a root changes type with its first digit; a child keeps the one of its parent
          if (!parent) {
            const rootType = accountTypeOfRoot(input.code);
            if (!rootType) throw accountingErrors.accountCodeInvalid(formatCodeMask(mask));
            type = rootType;
          }
        }
        if (input.type !== undefined && input.type !== type) throw accountingErrors.accountTypeMismatch();
        if (type !== current.type) data.type = type;
        if (input.nature !== undefined && input.nature !== current.nature) {
          if (movements) throw accountingErrors.accountHasMovements();
          data.nature = input.nature;
        } else if (type !== current.type) {
          data.nature = accountNature(type);
        }
        if (input.currency !== undefined && input.currency !== current.currency) {
          if (movements) throw accountingErrors.accountHasMovements();
          data.currency = input.currency;
        }
        if (input.name !== undefined) data.name = input.name.trim();
        if (input.requiresParty !== undefined) data.requiresParty = input.requiresParty;
        if (input.requiresCostCenter !== undefined) data.requiresCostCenter = input.requiresCostCenter;
        if (input.cashFlowClass !== undefined) data.cashFlowClass = input.cashFlowClass;
        if (input.statementSection !== undefined) data.statementSection = input.statementSection;

        const row = await tx.account.update({ where: { id }, data });
        await this.audit.log({ action: 'accounting.account.update', entity: 'Account', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
      });
      return this.get(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw accountingErrors.accountCodeTaken(input.code ?? '');
      throw error;
    }
  }

  /** Deactivating hides the account from the pickers; it keeps its history. */
  async deactivate(id: string): Promise<AccountItem> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id, accountingErrors.accountNotFound);
      if (current.status === 'INACTIVE') return;
      if ((await tx.account.count({ where: { parentId: id, status: 'ACTIVE' } })) > 0) throw accountingErrors.accountHasActiveChildren();
      const mapped = await tx.accountMapping.findMany({ where: { accountId: id }, select: { role: true } });
      if (mapped.length > 0) throw accountingErrors.accountInUseByMapping(mapped.map((row) => row.role));
      const row = await tx.account.update({ where: { id }, data: { status: 'INACTIVE' } });
      await this.audit.log({ action: 'accounting.account.deactivate', entity: 'Account', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
    });
    return this.get(id);
  }

  async activate(id: string): Promise<AccountItem> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id, accountingErrors.accountNotFound);
      if (current.status === 'ACTIVE') return;
      if (current.parentId) {
        const parent = await tx.account.findFirst({ where: { id: current.parentId }, select: { status: true } });
        if (parent?.status !== 'ACTIVE') throw accountingErrors.accountParentInactive();
      }
      const row = await tx.account.update({ where: { id }, data: { status: 'ACTIVE' } });
      await this.audit.log({ action: 'accounting.account.activate', entity: 'Account', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id, accountingErrors.accountNotFound);
      if ((await tx.journalLine.count({ where: { accountId: id } })) > 0) throw accountingErrors.accountHasMovements();
      if ((await tx.account.count({ where: { parentId: id } })) > 0) throw accountingErrors.accountHasChildren();
      const mapped = await tx.accountMapping.findMany({ where: { accountId: id }, select: { role: true } });
      if (mapped.length > 0) throw accountingErrors.accountInUseByMapping(mapped.map((row) => row.role));
      await tx.account.delete({ where: { id } });
      // the parent becomes a leaf again when it loses its last child; locked so a concurrent create under it cannot slip in between
      if (current.parentId) {
        await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${current.parentId}::uuid FOR UPDATE`;
        const left = await tx.account.count({ where: { parentId: current.parentId } });
        if (left === 0) await tx.account.update({ where: { id: current.parentId }, data: { isPostable: true } });
      }
      await this.audit.log({ action: 'accounting.account.delete', entity: 'Account', entityId: id, before: audited(current) }, tx as unknown as Prisma.TransactionClient);
    });
  }

  /** The row, locked until the transaction ends. */
  private async lock(tx: TenantTransaction, id: string, notFound: () => Error): Promise<AccountRow> {
    const row = await tx.account.findFirst({ where: { id } });
    if (!row) throw notFound();
    await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${id}::uuid FOR UPDATE`;
    // read again under the lock: the first read may predate a change that was waiting
    return (await tx.account.findFirst({ where: { id } })) ?? row;
  }
}
