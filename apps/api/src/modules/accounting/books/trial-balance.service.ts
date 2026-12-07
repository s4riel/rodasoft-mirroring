import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, TRIAL_BALANCE_MAX_LEVEL, isTrialBalanced, laPazToday, rollupTrialBalance, type TrialBalanceQuery, type TrialBalanceResponse } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';
import { dayOf } from '../accounting-validation';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * HU-CON-18 · The trial balance ("Balance de comprobación de sumas y saldos"): per account the debits and credits of the months asked (Sumas) and the
 * balance they leave on the debit or the credit side (Saldos), rolled up to the level asked. Only posted and reversed entries count. The range lies within
 * one fiscal year; by default it runs from its first month, so the opening entry is included. The total of debits must equal the total of credits.
 */
@Injectable()
export class TrialBalanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  async get(query: TrialBalanceQuery): Promise<TrialBalanceResponse> {
    const level = query.level ?? TRIAL_BALANCE_MAX_LEVEL;
    if (!Number.isInteger(level) || level < 1 || level > TRIAL_BALANCE_MAX_LEVEL) throw accountingErrors.rangeInvalid();
    const toPeriod = query.toPeriod ?? laPazToday(new Date()).slice(0, 7);
    if (!PERIOD.test(toPeriod) || (query.fromPeriod !== undefined && !PERIOD.test(query.fromPeriod))) throw accountingErrors.rangeInvalid();

    const last = await this.prisma.tenant.accountingPeriod.findFirst({ where: { period: toPeriod }, include: { fiscalYear: { select: { year: true } } } });
    if (!last) throw accountingErrors.fiscalYearNotFound();
    const first = query.fromPeriod
      ? await this.prisma.tenant.accountingPeriod.findFirst({ where: { period: query.fromPeriod } })
      : await this.prisma.tenant.accountingPeriod.findFirst({ where: { fiscalYearId: last.fiscalYearId }, orderBy: { period: 'asc' } });
    if (!first) throw accountingErrors.fiscalYearNotFound();
    if (first.fiscalYearId !== last.fiscalYearId) throw accountingErrors.periodRangeCrossesFiscalYear();
    if (first.period > last.period) throw accountingErrors.rangeInvalid();

    const from = dayOf(first.startDate);
    const to = dayOf(last.endDate);
    const [accounts, sums, openMonths] = await Promise.all([
      this.prisma.tenant.account.findMany({ select: { id: true, code: true, name: true, level: true, parentId: true, type: true, nature: true, isPostable: true } }),
      this.sums(from, to),
      this.prisma.tenant.accountingPeriod.count({ where: { status: 'OPEN', fiscalYearId: last.fiscalYearId, period: { gte: first.period, lte: last.period } } }),
    ]);
    const rolled = rollupTrialBalance(accounts, sums, level);
    return {
      fiscalYear: last.fiscalYear.year,
      fromPeriod: first.period,
      toPeriod: last.period,
      from,
      to,
      level,
      rows: query.withoutMovement ? rolled.rows : rolled.rows.filter((row) => row.hasMovement),
      totals: rolled.totals,
      balanced: isTrialBalanced(rolled.totals),
      draft: openMonths > 0,
    };
  }

  /** Debits and credits per account over the range: one grouped statement. The SQL does not go through the tenant extension, so it filters `company_id`. */
  private async sums(from: string, to: string): Promise<Map<string, { debit: string; credit: string }>> {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The trial balance needs a company in the request context');
    const rows = await this.prisma.$queryRaw<{ account_id: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>`
      SELECT l.account_id, SUM(l.debit) AS debit, SUM(l.credit) AS credit
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.company_id = ${companyId}::uuid AND e.company_id = ${companyId}::uuid
        AND e.status::text IN ('POSTED', 'REVERSED')
        AND e.date >= ${from}::date AND e.date <= ${to}::date
      GROUP BY l.account_id`;
    return new Map(rows.map((row) => [row.account_id, { debit: Decimal.of(row.debit.toFixed(2)).toString(), credit: Decimal.of(row.credit.toFixed(2)).toString() }]));
  }
}
