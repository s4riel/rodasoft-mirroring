import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantClient } from '../prisma/prisma.service';

/** The part of a transaction client the guard uses (the tenant client's transaction and the plain one both fit). */
type GuardTx = Pick<TenantClient, '$executeRaw' | 'accountingPeriod'>;

export interface OpenPeriod {
  id: string;
  fiscalYearId: string;
  /** The fiscal year's number, which numbers the entries. */
  fiscalYear: number;
  period: string;
}

/**
 * Keeps a closed accounting month from receiving entries (HU-CON-02, 10, 11), the same way `VatPeriodGuard` does for the VAT books.
 * A write that belongs to a period (posting or reversing an entry) calls `assertOpen` inside its transaction: it takes the advisory lock
 * of (company, period) and reads the period under it. Closing and reopening a month (HU-CON-06) take the same lock, so a close and a
 * posting of the same month never interleave. The worker takes the same lock in SQL (`acct-period:<company>` / the period).
 */
@Injectable()
export class AccountingPeriodGuard {
  /** The month `YYYY-MM` an accounting day belongs to. */
  periodOf(day: string): string {
    return day.slice(0, 7);
  }

  /** Waits for whoever holds the lock of the period; released when the transaction ends. */
  async lock(tx: Pick<TenantClient, '$executeRaw'>, companyId: string, period: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-period:${companyId}`}), hashtext(${period}))`;
  }

  /** Locks the period and returns it, or refuses: 404 `FISCAL_YEAR_NOT_FOUND` when no fiscal year covers it, 409 `ACCOUNTING_PERIOD_CLOSED` when it is closed. */
  async assertOpen(tx: GuardTx, companyId: string, period: string): Promise<OpenPeriod> {
    await this.lock(tx, companyId, period);
    const row = await tx.accountingPeriod.findFirst({ where: { companyId, period }, select: { id: true, fiscalYearId: true, status: true, fiscalYear: { select: { year: true } } } });
    if (!row) throw accountingPeriodErrors.fiscalYearNotFound(period);
    if (row.status !== 'OPEN') throw accountingPeriodErrors.closed(period);
    return { id: row.id, fiscalYearId: row.fiscalYearId, fiscalYear: row.fiscalYear.year, period };
  }
}

export const accountingPeriodErrors = {
  closed: (period: string) => new ConflictException({ code: 'ACCOUNTING_PERIOD_CLOSED', message: 'The accounting period is closed', details: { period } }),
  fiscalYearNotFound: (period: string) => new NotFoundException({ code: 'FISCAL_YEAR_NOT_FOUND', message: 'No fiscal year covers the period', details: { period } }),
};
