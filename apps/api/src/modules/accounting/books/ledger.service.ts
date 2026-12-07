import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  LEDGER_PAGE_SIZE_DEFAULT,
  LEDGER_PAGE_SIZE_MAX,
  balanceOf,
  fiscalYearStartOf,
  formatEntryNumber,
  openingFrom,
  type EntryType,
  type LedgerAccount,
  type LedgerQuery,
  type LedgerResponse,
  type LedgerRow,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';
import { dayOf, isRealDay } from '../accounting-validation';
import { EntrySourcesService, sourceKey } from '../entries/entry-sources.service';

/** A ledger resolved to what the SQL needs: the account and the accounts below it, the range and where the opening balance starts. */
export interface LedgerScope {
  account: LedgerAccount;
  ids: string[];
  from: string;
  to: string;
  openingStart: string | null;
  filters: Pick<LedgerQuery, 'partyType' | 'partyId' | 'costCenterId'>;
}

interface RawRow {
  entry_id: string;
  number: number | null;
  type: EntryType;
  year: number | null;
  date: Date;
  gloss: string;
  line_gloss: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  party_type: string | null;
  party_id: string | null;
  code: string;
  name: string;
  source_type: string | null;
  source_id: string | null;
  running: Prisma.Decimal;
}

/** The accounts below `rootId`, found by walking `parentId` (the hierarchy, not the shape of the codes). */
function descendantsOf(rootId: string, chart: readonly { id: string; parentId: string | null }[]): string[] {
  const children = new Map<string, string[]>();
  for (const row of chart) if (row.parentId) children.set(row.parentId, [...(children.get(row.parentId) ?? []), row.id]);
  const found: string[] = [];
  const queue = [...(children.get(rootId) ?? [])];
  while (queue.length) {
    const id = queue.shift() as string;
    found.push(id);
    queue.push(...(children.get(id) ?? []));
  }
  return found;
}

/**
 * HU-CON-05 · The general ledger of one account over a range of days: the opening balance, the movements with voucher, gloss and third party, and the
 * balance after each one. Only posted and reversed entries count (a reversed entry and its mirror cancel out). Balances are signed by the nature of the account.
 * The aggregation is done in Postgres: the running balance is a window function over the whole range, so a page shows the same balance it would in a long list.
 * The SQL does not go through the tenant extension, so every statement filters `company_id` itself.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly sources: EntrySourcesService,
  ) {}

  /** Validates the query and finds the account, the accounts below it (an aggregate account carries its descendants) and the start of the opening balance. */
  async scope(query: LedgerQuery): Promise<LedgerScope> {
    if (!isRealDay(query.from) || !isRealDay(query.to) || query.from > query.to) throw accountingErrors.rangeInvalid();
    const account = await this.prisma.tenant.account.findFirst({ where: { id: query.accountId }, select: { id: true, code: true, name: true, type: true, nature: true, isPostable: true } });
    if (!account) throw accountingErrors.accountNotFound();
    const [chart, years] = await Promise.all([
      this.prisma.tenant.account.findMany({ select: { id: true, parentId: true } }),
      this.prisma.tenant.fiscalYear.findMany({ select: { startDate: true } }),
    ]);
    const below = descendantsOf(account.id, chart);
    const start = fiscalYearStartOf(query.from, years.map((year) => dayOf(year.startDate)));
    return {
      account,
      ids: [account.id, ...below],
      from: query.from,
      to: query.to,
      openingStart: openingFrom(account.type, query.from, start),
      filters: { partyType: query.partyType, partyId: query.partyId, costCenterId: query.costCenterId },
    };
  }

  async get(query: LedgerQuery): Promise<LedgerResponse> {
    const scope = await this.scope(query);
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(LEDGER_PAGE_SIZE_MAX, Math.max(1, query.pageSize ?? LEDGER_PAGE_SIZE_DEFAULT));
    const [opening, totals, items] = await Promise.all([this.opening(scope), this.totals(scope), this.rows(scope, (page - 1) * pageSize, pageSize)]);
    const closing = opening.add(balanceOf(scope.account.nature, totals.debit, totals.credit));
    return {
      account: scope.account,
      from: scope.from,
      to: scope.to,
      openingBalance: opening.toString(),
      items: items.map((row) => this.withBalance(row, opening)),
      total: totals.count,
      page,
      pageSize,
      totals: { debit: totals.debit.toString(), credit: totals.credit.toString() },
      closingBalance: closing.toString(),
    };
  }

  /** The row as the API returns it: the balance after it is the opening balance plus the running balance of the range. */
  withBalance(row: Omit<LedgerRow, 'balance'> & { signed: Decimal }, opening: Decimal): LedgerRow {
    const { signed, ...rest } = row;
    return { ...rest, balance: opening.add(signed).toString() };
  }

  /** The balance before the first day of the range (see `openingFrom` for where it starts). */
  async opening(scope: LedgerScope): Promise<Decimal> {
    const where = this.where(scope, scope.openingStart ? Prisma.sql`AND e.date >= ${scope.openingStart}::date` : Prisma.empty, Prisma.sql`AND e.date < ${scope.from}::date`);
    const [row] = await this.prisma.$queryRaw<{ debit: Prisma.Decimal | null; credit: Prisma.Decimal | null }[]>`
      SELECT COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE ${where}`;
    return balanceOf(scope.account.nature, dec(row?.debit), dec(row?.credit));
  }

  /** Debit, credit and number of movements of the whole range. */
  async totals(scope: LedgerScope): Promise<{ debit: Decimal; credit: Decimal; count: number }> {
    const where = this.where(scope, Prisma.sql`AND e.date >= ${scope.from}::date`, Prisma.sql`AND e.date <= ${scope.to}::date`);
    const [row] = await this.prisma.$queryRaw<{ debit: Prisma.Decimal | null; credit: Prisma.Decimal | null; count: bigint }[]>`
      SELECT COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit, COUNT(*) AS count
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE ${where}`;
    return { debit: dec(row?.debit), credit: dec(row?.credit), count: Number(row?.count ?? 0n) };
  }

  /**
   * `take` movements from `skip`, in date and voucher order. `signed` is the running balance of the range (not yet shifted by the opening balance),
   * already signed by the nature of the account.
   */
  async rows(scope: LedgerScope, skip: number, take: number): Promise<(Omit<LedgerRow, 'balance'> & { signed: Decimal })[]> {
    const where = this.where(scope, Prisma.sql`AND e.date >= ${scope.from}::date`, Prisma.sql`AND e.date <= ${scope.to}::date`);
    const raw = await this.prisma.$queryRaw<RawRow[]>`
      SELECT * FROM (
        SELECT e.id AS entry_id, e.number, e.type::text AS type, fy.year AS year, e.date, e.gloss, l.gloss AS line_gloss, l.debit, l.credit,
               l.party_type::text AS party_type, l.party_id, a.code, a.name, e.source_type, e.source_id,
               SUM(l.debit - l.credit) OVER w AS running,
               ROW_NUMBER() OVER w AS rn
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l.entry_id
        JOIN accounts a ON a.id = l.account_id
        LEFT JOIN fiscal_years fy ON fy.id = e.fiscal_year_id
        WHERE ${where}
        WINDOW w AS (ORDER BY e.date, e.number, e.type, e.id, l.line_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
      ) ranked
      WHERE rn > ${skip} AND rn <= ${skip + take}
      ORDER BY rn`;
    const [parties, sources] = await Promise.all([
      this.partyNames(raw),
      this.sources.resolve(raw.filter((row) => row.source_type && row.source_id).map((row) => ({ type: row.source_type as string, id: row.source_id as string }))),
    ]);
    const sign = scope.account.nature === 'DEBIT' ? 1 : -1;
    return raw.map((row) => ({
      entryId: row.entry_id,
      entryNumber: row.number !== null && row.year !== null ? formatEntryNumber(row.type, row.year, row.number) : '',
      date: dayOf(row.date),
      gloss: row.line_gloss ? `${row.gloss} · ${row.line_gloss}` : row.gloss,
      accountCode: row.code,
      accountName: row.name,
      partyName: row.party_id ? (parties.get(row.party_id) ?? null) : null,
      debit: dec(row.debit).toString(),
      credit: dec(row.credit).toString(),
      source: row.source_type && row.source_id ? (sources.get(sourceKey({ type: row.source_type, id: row.source_id })) ?? null) : null,
      signed: sign === 1 ? dec(row.running) : dec(row.running).neg(),
    }));
  }

  /** The conditions every ledger statement shares: this company, these accounts, only booked entries, and the party and cost center filters. */
  private where(scope: LedgerScope, lower: Prisma.Sql, upper: Prisma.Sql): Prisma.Sql {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The ledger needs a company in the request context');
    const { partyType, partyId, costCenterId } = scope.filters;
    return Prisma.sql`l.company_id = ${companyId}::uuid AND e.company_id = ${companyId}::uuid
      AND l.account_id = ANY(${scope.ids}::uuid[])
      AND e.status::text IN ('POSTED', 'REVERSED')
      ${partyType ? Prisma.sql`AND l.party_type::text = ${partyType}` : Prisma.empty}
      ${partyId ? Prisma.sql`AND l.party_id = ${partyId}::uuid` : Prisma.empty}
      ${costCenterId ? Prisma.sql`AND l.cost_center_id = ${costCenterId}::uuid` : Prisma.empty}
      ${lower} ${upper}`;
  }

  private async partyNames(rows: readonly RawRow[]): Promise<Map<string, string>> {
    const ids = (type: string) => [...new Set(rows.filter((row) => row.party_type === type && row.party_id).map((row) => row.party_id as string))];
    const customers = ids('CUSTOMER');
    const suppliers = ids('SUPPLIER');
    const [foundCustomers, foundSuppliers] = await Promise.all([
      customers.length ? this.prisma.tenant.customer.findMany({ where: { id: { in: customers } }, select: { id: true, name: true } }) : [],
      suppliers.length ? this.prisma.tenant.supplier.findMany({ where: { id: { in: suppliers } }, select: { id: true, name: true } }) : [],
    ]);
    return new Map([...foundCustomers, ...foundSuppliers].map((row) => [row.id, row.name]));
  }
}

const dec = (value: Prisma.Decimal | null | undefined): Decimal => Decimal.of(value ? value.toFixed(2) : '0');
