import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  fiscalYearOfDay,
  fiscalYearRange,
  isConsecutiveFiscalYear,
  laPazToday,
  nextFiscalYear,
  periodsOfFiscalYear,
  type AccountingPeriodItem,
  type FiscalYearItem,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { loadUserNames } from '../../crm/crm-user-names';
import { dayOf, isUniqueViolation } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';

const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** Creates a fiscal year with its 12 open periods. The caller holds the company's fiscal-year lock (see `createYear`). */
export async function insertFiscalYear(tx: Pick<TenantTransaction, 'fiscalYear'>, companyId: string, yearEnd: string, year: number): Promise<{ id: string }> {
  const range = fiscalYearRange(yearEnd, year);
  return tx.fiscalYear.create({
    data: {
      companyId,
      year,
      startDate: asDate(range.startDate),
      endDate: asDate(range.endDate),
      periods: {
        create: periodsOfFiscalYear(yearEnd, year).map((period) => ({
          companyId,
          period: period.period,
          startDate: asDate(period.startDate),
          endDate: asDate(period.endDate),
        })),
      },
    },
    select: { id: true },
  });
}

/** Fiscal years and their monthly periods (HU-CON-08). Closing and reopening a month is `closings/closings.service.ts` (HU-CON-06); closing a year is `closings/year-close.service.ts` (HU-CON-23). */
@Injectable()
export class FiscalYearsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async list(): Promise<FiscalYearItem[]> {
    const rows = await this.prisma.tenant.fiscalYear.findMany({ orderBy: { year: 'desc' } });
    const names = await loadUserNames(this.prisma, rows.map((row) => row.closedById));
    return rows.map((row) => ({
      id: row.id,
      year: row.year,
      startDate: dayOf(row.startDate),
      endDate: dayOf(row.endDate),
      status: row.status,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: row.closedById ? (names.get(row.closedById) ?? null) : null,
    }));
  }

  async periods(fiscalYearId: string): Promise<AccountingPeriodItem[]> {
    const year = await this.prisma.tenant.fiscalYear.findFirst({ where: { id: fiscalYearId }, select: { id: true } });
    if (!year) throw accountingErrors.fiscalYearNotFound();
    const rows = await this.prisma.tenant.accountingPeriod.findMany({ where: { fiscalYearId }, orderBy: { period: 'asc' } });
    const names = await loadUserNames(this.prisma, rows.flatMap((row) => [row.closedById, row.reopenedById]));
    return rows.map((row) => ({
      id: row.id,
      period: row.period,
      startDate: dayOf(row.startDate),
      endDate: dayOf(row.endDate),
      status: row.status,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: row.closedById ? (names.get(row.closedById) ?? null) : null,
      reopenedAt: row.reopenedAt?.toISOString() ?? null,
      reopenedByName: row.reopenedById ? (names.get(row.reopenedById) ?? null) : null,
      reopenReason: row.reopenReason,
    }));
  }

  /** The year `create` would make when none is given. */
  async nextYear(): Promise<number> {
    const years = (await this.prisma.tenant.fiscalYear.findMany({ select: { year: true } })).map((row) => row.year);
    const yearEnd = await this.settings.get('accounting.fiscalYearEnd');
    return nextFiscalYear(years, fiscalYearOfDay(yearEnd, laPazToday(new Date())));
  }

  /** Creates the given year (default: the one after the last) with its 12 periods. The years must be consecutive. */
  async create(year?: number): Promise<FiscalYearItem> {
    const companyId = this.cls.get('companyId') ?? '';
    const yearEnd = await this.settings.get('accounting.fiscalYearEnd');
    try {
      const id = await this.prisma.tenant.$transaction(async (tx) => {
        // one creation at a time per company: the second one finds the first one's year
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-fy:${companyId}`}))`;
        const years = (await tx.fiscalYear.findMany({ select: { year: true } })).map((row) => row.year);
        const wanted = year ?? nextFiscalYear(years, fiscalYearOfDay(yearEnd, laPazToday(new Date())));
        if (years.includes(wanted)) throw accountingErrors.fiscalYearExists(wanted);
        if (!isConsecutiveFiscalYear(years, wanted)) throw accountingErrors.fiscalYearNotConsecutive(Math.max(...years) + 1);
        const created = await insertFiscalYear(tx, companyId, yearEnd, wanted);
        await this.audit.log({ action: 'accounting.fiscal-year.create', entity: 'FiscalYear', entityId: created.id, after: { year: wanted } }, tx as unknown as Prisma.TransactionClient);
        return created.id;
      });
      return (await this.list()).find((row) => row.id === id) as FiscalYearItem;
    } catch (error) {
      if (isUniqueViolation(error)) throw accountingErrors.fiscalYearExists(year ?? 0);
      throw error;
    }
  }
}
