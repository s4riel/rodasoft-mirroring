import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { Decimal, type AccountSums, type EquityMovement, type StatementAccount } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';

/** Which posted lines to add up. Only POSTED and REVERSED entries ever count. */
export interface SumsFilter {
  /** First day, inclusive. */
  from?: string;
  /** Last day, inclusive. */
  to?: string;
  /** Only days before this one (exclusive): everything posted before a fiscal year starts. */
  before?: string;
  /** One cost center, or `NONE` for the lines that have none. */
  costCenter?: string | 'NONE';
  /** Leave the year-end closing entries out (an income statement of a closed year shows the real figures). */
  excludeClosing?: boolean;
  /** Only the entries of one type, such as `OPENING`. */
  onlyType?: string;
}

/** What the reads need from a client: the service's own, or the transaction of a snapshot. */
export type BalancesClient = Pick<Prisma.TransactionClient, '$queryRaw' | 'account'>;

const snapshotStore = new AsyncLocalStorage<BalancesClient>();

export type SumsByAccount = Map<string, AccountSums>;

const money = (value: Prisma.Decimal): string => Decimal.of(value.toFixed(2)).toString();

/** The sum of two maps of sums, account by account. */
export function addSums(...maps: ReadonlyMap<string, AccountSums>[]): SumsByAccount {
  const result: SumsByAccount = new Map();
  for (const map of maps) {
    for (const [id, sums] of map) {
      const current = result.get(id);
      result.set(
        id,
        current
          ? { debit: Decimal.of(current.debit).add(Decimal.of(sums.debit)).toString(), credit: Decimal.of(current.credit).add(Decimal.of(sums.credit)).toString() }
          : { debit: sums.debit, credit: sums.credit },
      );
    }
  }
  return result;
}

/** The day before `day` (`YYYY-MM-DD`). */
export function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * The raw reads every book and statement shares: debits and credits per account over a range, the equity movements by entry type, and the chart as the
 * statements see it. The SQL does not go through the tenant extension, so it filters `company_id` itself.
 */
@Injectable()
export class AccountBalancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  /**
   * Runs `work` with every read of the books (sums, chart) going through `db`, the transaction of a snapshot: the statements that call this service then see
   * the same moment as the rest of the book that is being written.
   */
  runInSnapshot<T>(db: BalancesClient, work: () => Promise<T>): Promise<T> {
    return snapshotStore.run(db, work);
  }

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The books need a company in the request context');
    return companyId;
  }

  private where(filter: SumsFilter, companyId: string): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`l.company_id = ${companyId}::uuid`,
      Prisma.sql`e.company_id = ${companyId}::uuid`,
      Prisma.sql`e.status::text IN ('POSTED', 'REVERSED')`,
    ];
    if (filter.from) conditions.push(Prisma.sql`e.date >= ${filter.from}::date`);
    if (filter.to) conditions.push(Prisma.sql`e.date <= ${filter.to}::date`);
    if (filter.before) conditions.push(Prisma.sql`e.date < ${filter.before}::date`);
    if (filter.costCenter === 'NONE') conditions.push(Prisma.sql`l.cost_center_id IS NULL`);
    else if (filter.costCenter) conditions.push(Prisma.sql`l.cost_center_id = ${filter.costCenter}::uuid`);
    if (filter.excludeClosing) conditions.push(Prisma.sql`e.type::text <> 'CLOSING'`);
    if (filter.onlyType) conditions.push(Prisma.sql`e.type::text = ${filter.onlyType}`);
    return Prisma.join(conditions, ' AND ');
  }

  /** Debits and credits per account over the filter: one grouped statement. */
  async sums(filter: SumsFilter, db?: Pick<BalancesClient, '$queryRaw'>): Promise<SumsByAccount> {
    const companyId = this.companyId();
    const rows = await (db ?? snapshotStore.getStore() ?? this.prisma).$queryRaw<{ account_id: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>`
      SELECT l.account_id, SUM(l.debit) AS debit, SUM(l.credit) AS credit
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE ${this.where(filter, companyId)}
      GROUP BY l.account_id`;
    return new Map(rows.map((row) => [row.account_id, { debit: money(row.debit), credit: money(row.credit) }]));
  }

  /** What the equity accounts moved between two days, by account and entry type (the opening and closing entries have their own rows in the statement). */
  async equityMovements(from: string, to: string): Promise<EquityMovement[]> {
    const companyId = this.companyId();
    const rows = await (snapshotStore.getStore() ?? this.prisma).$queryRaw<{ account_id: string; entry_type: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>`
      SELECT l.account_id, e.type::text AS entry_type, SUM(l.debit) AS debit, SUM(l.credit) AS credit
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE ${this.where({ from, to }, companyId)} AND a.type::text = 'EQUITY'
      GROUP BY l.account_id, e.type`;
    return rows.map((row) => ({ accountId: row.account_id, entryType: row.entry_type, debit: money(row.debit), credit: money(row.credit) }));
  }

  /** The chart as the statements read it. */
  async accounts(db?: Pick<BalancesClient, 'account'>): Promise<StatementAccount[]> {
    return (db ?? snapshotStore.getStore() ?? (this.prisma.tenant as unknown as Pick<BalancesClient, 'account'>)).account.findMany({
      select: { id: true, code: true, name: true, level: true, parentId: true, type: true, nature: true, isPostable: true, cashFlowClass: true, statementSection: true },
    });
  }
}
