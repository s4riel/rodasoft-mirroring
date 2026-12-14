import { Injectable } from '@nestjs/common';
import {
  Decimal,
  TRIAL_BALANCE_MAX_LEVEL,
  buildBalanceSheet,
  buildCashFlow,
  buildEquityChanges,
  buildIncomeStatement,
  laPazToday,
  netResultOf,
  sameDayLastYear,
  type BalanceSheetQuery,
  type BalanceSheetResponse,
  type CashFlowResponse,
  type EquityChangesResponse,
  type IncomeStatementQuery,
  type IncomeStatementResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { accountingErrors } from '../accounting.errors';
import { dayOf, isRealDay } from '../accounting-validation';
import { AccountBalancesService, addSums, type SumsByAccount } from '../books/account-balances';
import { loadBookHeader } from '../books/book-header';
import type { BookSignatures } from '../books/book-pdf';

export interface FiscalYearSpan {
  id: string;
  year: number;
  start: string;
  end: string;
}

/**
 * HU-CON-19, 20, 21 · The four financial statements, read from the posted entries (the books). Until the year-end close exists the result of the fiscal year
 * is computed (income minus expense), so the balance sheet balances without it. The rules live in `libs/domain` (`financial-statements.ts`); this reads the
 * sums and puts the answer together.
 */
@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly balances: AccountBalancesService,
    private readonly settings: SettingsService,
  ) {}

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The statements need a company in the request context');
    return companyId;
  }

  async fiscalYears(): Promise<FiscalYearSpan[]> {
    const rows = await this.prisma.tenant.fiscalYear.findMany({ orderBy: { startDate: 'asc' } });
    return rows.map((row) => ({ id: row.id, year: row.year, start: dayOf(row.startDate), end: dayOf(row.endDate) }));
  }

  /** The fiscal year of a fiscal-year id, or the one that holds today (the last one when today is past the books). */
  async fiscalYearById(id: string | undefined): Promise<FiscalYearSpan> {
    const years = await this.fiscalYears();
    if (id) {
      const found = years.find((year) => year.id === id);
      if (!found) throw accountingErrors.fiscalYearNotFound();
      return found;
    }
    const today = laPazToday(new Date());
    const current = years.find((year) => year.start <= today && today <= year.end) ?? years[years.length - 1];
    if (!current) throw accountingErrors.fiscalYearNotFound();
    return current;
  }

  private yearOf(years: readonly FiscalYearSpan[], day: string): FiscalYearSpan | undefined {
    return years.find((year) => year.start <= day && day <= year.end);
  }

  private level(value: number | undefined): number {
    const level = value ?? TRIAL_BALANCE_MAX_LEVEL;
    if (!Number.isInteger(level) || level < 1 || level > TRIAL_BALANCE_MAX_LEVEL) throw accountingErrors.rangeInvalid();
    return level;
  }

  /** The signature block settings. */
  async signatures(): Promise<BookSignatures> {
    const [legalRepName, legalRepId, accountantName, accountantRegistration] = await Promise.all([
      this.settings.get('accounting.signatures.legalRepName'),
      this.settings.get('accounting.signatures.legalRepId'),
      this.settings.get('accounting.signatures.accountantName'),
      this.settings.get('accounting.signatures.accountantRegistration'),
    ]);
    return { legalRepName, legalRepId, accountantName, accountantRegistration };
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------------
  // Balance sheet
  // ------------------------------------------------------------------------------------------------------------------------------------------------

  /** What the balance sheet reads at one date: the balances up to it and the result of the fiscal year and of the years before. */
  private async sheetSide(years: readonly FiscalYearSpan[], accounts: Awaited<ReturnType<AccountBalancesService['accounts']>>, date: string) {
    const year = this.yearOf(years, date);
    if (!year) return { balances: new Map() as SumsByAccount, resultOfYear: '0.00', resultOfPriorYears: '0.00', year: null };
    const [balances, inYear, before] = await Promise.all([
      this.balances.sums({ to: date }),
      this.balances.sums({ from: year.start, to: date }),
      this.balances.sums({ before: year.start }),
    ]);
    return {
      balances,
      resultOfYear: netResultOf(accounts, inYear).toString(),
      resultOfPriorYears: netResultOf(accounts, before).toString(),
      year,
    };
  }

  async balanceSheet(query: BalanceSheetQuery): Promise<BalanceSheetResponse> {
    const level = this.level(query.level);
    const years = await this.fiscalYears();
    const date = query.date ?? this.defaultDay(years);
    if (!isRealDay(date)) throw accountingErrors.rangeInvalid();
    const year = this.yearOf(years, date);
    if (!year) throw accountingErrors.statementDateOutOfBooks();

    const accounts = await this.balances.accounts();
    const current = await this.sheetSide(years, accounts, date);
    const previousDate = query.compare ? sameDayLastYear(date) : null;
    const previous = previousDate ? await this.sheetSide(years, accounts, previousDate) : null;
    const sheet = buildBalanceSheet(accounts, current, { level, compare: previous ?? undefined });
    const header = await loadBookHeader(this.prisma, this.companyId(), year.start, date);
    return {
      date,
      previousDate,
      fiscalYear: year.year,
      fiscalYearStart: year.start,
      level,
      rows: sheet.rows,
      totals: sheet.totals,
      resultOfYear: sheet.resultOfYear,
      resultOfPriorYears: sheet.resultOfPriorYears,
      balanced: sheet.balanced,
      draft: header.draft,
    };
  }

  /** Today when it is inside the books, otherwise the last day of the last fiscal year. */
  private defaultDay(years: readonly FiscalYearSpan[]): string {
    const today = laPazToday(new Date());
    if (this.yearOf(years, today)) return today;
    const last = years[years.length - 1];
    return last ? last.end : today;
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------------
  // Income statement
  // ------------------------------------------------------------------------------------------------------------------------------------------------

  async incomeStatement(query: IncomeStatementQuery): Promise<IncomeStatementResponse> {
    const level = this.level(query.level);
    const years = await this.fiscalYears();
    const defaultYear = years.find((year) => year.id === this.yearOf(years, this.defaultDay(years))?.id);
    const from = query.from ?? defaultYear?.start;
    const to = query.to ?? (defaultYear ? (this.defaultDay(years) < defaultYear.end ? this.defaultDay(years) : defaultYear.end) : undefined);
    if (!from || !to) throw accountingErrors.statementDateOutOfBooks();
    if (!isRealDay(from) || !isRealDay(to) || from > to) throw accountingErrors.rangeInvalid();
    const first = this.yearOf(years, from);
    const last = this.yearOf(years, to);
    if (!first || !last) throw accountingErrors.statementDateOutOfBooks();
    if (first.id !== last.id) throw accountingErrors.periodRangeCrossesFiscalYear();

    let costCenter: IncomeStatementResponse['costCenter'] = null;
    if (query.costCenterId) {
      const found = await this.prisma.tenant.costCenter.findFirst({ where: { id: query.costCenterId }, select: { id: true, code: true, name: true } });
      if (!found) throw accountingErrors.costCenterNotFound();
      costCenter = found;
    }

    const accounts = await this.balances.accounts();
    const filter = { excludeClosing: true, costCenter: costCenter?.id };
    const sums = await this.balances.sums({ from, to, ...filter });

    let previousFrom: string | null = null;
    let previousTo: string | null = null;
    let previousSums: SumsByAccount | undefined;
    if (query.compare) {
      previousFrom = sameDayLastYear(from);
      previousTo = sameDayLastYear(to);
      previousSums = await this.balances.sums({ from: previousFrom, to: previousTo, ...filter });
    }
    const statement = buildIncomeStatement(accounts, sums, { level, compare: previousSums });
    const untaggedResult = costCenter ? netResultOf(accounts, await this.balances.sums({ from, to, excludeClosing: true, costCenter: 'NONE' })).toString() : null;
    const header = await loadBookHeader(this.prisma, this.companyId(), from, to);
    return {
      from,
      to,
      previousFrom,
      previousTo,
      fiscalYear: first.year,
      level,
      costCenter,
      sections: statement.sections,
      subtotals: statement.subtotals,
      unclassified: statement.unclassified,
      untaggedResult,
      draft: header.draft,
    };
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------------
  // Statement of changes in equity and cash flow
  // ------------------------------------------------------------------------------------------------------------------------------------------------

  async equityChanges(fiscalYearId: string | undefined): Promise<EquityChangesResponse> {
    const year = await this.fiscalYearById(fiscalYearId);
    const accounts = await this.balances.accounts();
    const [before, inYear, movements, header] = await Promise.all([
      this.balances.sums({ before: year.start }),
      this.balances.sums({ from: year.start, to: year.end }),
      this.balances.equityMovements(year.start, year.end),
      loadBookHeader(this.prisma, this.companyId(), year.start, year.end),
    ]);
    const matrix = buildEquityChanges({
      accounts,
      before,
      movements,
      resultOfYear: netResultOf(accounts, inYear).toString(),
      resultOfPriorYears: netResultOf(accounts, before).toString(),
    });
    const sheet = await this.balanceSheet({ date: year.end, level: 1 });
    const closing = matrix.rows.find((row) => row.key === 'CLOSING');
    return {
      fiscalYear: year.year,
      from: year.start,
      to: year.end,
      columns: matrix.columns,
      rows: matrix.rows,
      balanced: closing !== undefined && Decimal.of(closing.total).eq(Decimal.of(sheet.totals.equity.current)),
      draft: header.draft,
    };
  }

  async cashFlow(fiscalYearId: string | undefined): Promise<CashFlowResponse> {
    const year = await this.fiscalYearById(fiscalYearId);
    const accounts = await this.balances.accounts();
    const [before, opening, inYear, header] = await Promise.all([
      this.balances.sums({ before: year.start }),
      this.balances.sums({ from: year.start, to: year.end, onlyType: 'OPENING' }),
      // the net result is the real one of the year: a year-end closing entry (HU-CON-23) must not zero it
      this.balances.sums({ from: year.start, to: year.end, excludeClosing: true }),
      loadBookHeader(this.prisma, this.companyId(), year.start, year.end),
    ]);
    // the end balances leave out the closing entries of this very year too: they only move the result between accounts, and counting them next to the
    // computed net result would count it twice (the closings of the years before are in `before`, which is where the year starts from)
    const end = addSums(before, inYear);
    // the opening entry brings the balances of the previous year in: they are the start, not a flow of the year
    const flow = buildCashFlow({ accounts, start: addSums(before, opening), end, netResult: netResultOf(accounts, inYear).toString() });
    return { fiscalYear: year.year, from: year.start, to: year.end, ...flow, draft: header.draft };
  }
}
