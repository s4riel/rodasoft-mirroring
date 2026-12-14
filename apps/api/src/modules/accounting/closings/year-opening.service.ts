import { Injectable } from '@nestjs/common';
import { yearOpeningInventory, type YearOpeningDocument, type YearCloseAccount } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { dayOf } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { AccountBalancesService, addSums } from '../books/account-balances';

/**
 * The opening of a fiscal year after a closed one (HU-CON-23): not an entry in the books but a document. Assets, liabilities and equity already carry over
 * from year to year, so the opening is the balances at the end of the previous year once its closing entries are in: everything up to its last day plus the
 * transfer to the accumulated results, which is dated the first day of the new year.
 */
@Injectable()
export class YearOpeningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: AccountBalancesService,
  ) {}

  /** The opening document of the year after `closed`; `nextStart` is the first day of that year. Reads through the snapshot when one is active. */
  async document(closed: { year: number; endDate: string }, nextStart: string, nextYear: number): Promise<YearOpeningDocument> {
    const [accounts, upToEnd, transfer] = await Promise.all([
      this.balances.accounts(),
      this.balances.sums({ to: closed.endDate }),
      // the only closing entries dated the first day of a year are the transfer of the year before
      this.balances.sums({ from: nextStart, to: nextStart, onlyType: 'CLOSING' }),
    ]);
    const inventory = yearOpeningInventory(accounts as YearCloseAccount[], addSums(upToEnd, transfer));
    return { ...inventory, fiscalYear: closed.year, nextYear, date: nextStart };
  }

  /** The opening of the year after a closed one, by the id of the closed year. 409 `FISCAL_YEAR_NOT_CLOSED` while it is open. */
  async forClosedYear(fiscalYearId: string): Promise<YearOpeningDocument> {
    const row = await this.prisma.tenant.fiscalYear.findFirst({ where: { id: fiscalYearId } });
    if (!row) throw accountingErrors.fiscalYearNotFound();
    if (row.status !== 'CLOSED') throw accountingErrors.fiscalYearNotClosed();
    const next = await this.prisma.tenant.fiscalYear.findFirst({ where: { year: row.year + 1 }, select: { startDate: true } });
    if (!next) throw accountingErrors.fiscalYearNotFound();
    return this.document({ year: row.year, endDate: dayOf(row.endDate) }, dayOf(next.startDate), row.year + 1);
  }

  /** The opening document of `year` when the year before it is closed, `null` when it is not (the books then carry their own opening entry). */
  async ofPreviousYear(year: { year: number; start: string }): Promise<YearOpeningDocument | null> {
    const previous = await this.prisma.tenant.fiscalYear.findFirst({ where: { year: year.year - 1, status: 'CLOSED' }, select: { year: true, endDate: true } });
    if (!previous) return null;
    return this.document({ year: previous.year, endDate: dayOf(previous.endDate) }, year.start, year.year);
  }
}
