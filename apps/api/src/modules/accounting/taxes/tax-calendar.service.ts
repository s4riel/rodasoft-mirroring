import { Injectable } from '@nestjs/common';
import {
  TAX_FORMS,
  isTaxForm,
  isTaxPeriodOf,
  laPazToday,
  nitLastDigit,
  parseTaxHolidays,
  taxDueDate,
  taxDueState,
  type TaxCalendarItem,
  type TaxCalendarResponse,
  type TaxForm,
  type TaxReturnStatus,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { accountingErrors } from '../accounting.errors';
import { dayOf } from './taxes.shared';

/** How many upcoming obligations the strip above the calendar lists. */
const UPCOMING_MAX = 8;

interface Context {
  nit: string;
  holidays: string[];
  soonDays: number;
  fiscalYearEnd: string;
}

/**
 * The tax calendar (HU-CON-24): the monthly forms of each month of a year and the yearly IUE, with the due date that the last digit of the company NIT
 * sets, the state of its return and the days left. The holidays and the days of notice are settings.
 */
@Injectable()
export class TaxCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
  ) {}

  async calendar(yearInput?: number): Promise<TaxCalendarResponse> {
    const today = laPazToday(new Date());
    const year = yearInput ?? Number(today.slice(0, 4));
    const context = await this.context();
    const items = await this.itemsOf([year - 1, year], context, today);
    return {
      year,
      today,
      nitDigit: nitLastDigit(context.nit) as number,
      items: items.filter((item) => item.period.startsWith(String(year))),
      upcoming: items
        .filter((item) => !this.isComplete(item) && item.days >= -60 && item.days <= 45)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.form.localeCompare(b.form))
        .slice(0, UPCOMING_MAX),
    };
  }

  /** The obligations that are still to file or pay, soonest first (the dashboard of HU-CON-35 and the reminder read them). */
  async pending(limit = UPCOMING_MAX): Promise<TaxCalendarItem[]> {
    const today = laPazToday(new Date());
    const year = Number(today.slice(0, 4));
    const items = await this.itemsOf([year - 1, year], await this.context(), today);
    return items.filter((item) => !this.isComplete(item) && item.days <= 60).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, limit);
  }

  /** The due date of one obligation; null when the NIT or the fiscal year are missing. */
  async dueDate(form: TaxForm, period: string): Promise<string | null> {
    if (!isTaxForm(form) || !isTaxPeriodOf(form, period)) throw accountingErrors.taxFormUnknown();
    const context = await this.context(false);
    return taxDueDate(form, period, context.nit, context.holidays, await this.yearEnd(form, period, context));
  }

  private isComplete(item: TaxCalendarItem): boolean {
    return item.status === 'PAID' || (item.status === 'FILED' && item.amountToPay !== null && Number(item.amountToPay) === 0);
  }

  private async itemsOf(years: number[], context: Context, today: string): Promise<TaxCalendarItem[]> {
    const returns = await this.prisma.tenant.taxReturn.findMany({
      where: { OR: years.map((year) => ({ period: { startsWith: String(year) } })) },
      select: { form: true, period: true, status: true, amountToPay: true, orderNumber: true },
    });
    const byKey = new Map(returns.map((row) => [`${row.form}:${row.period}`, row]));
    const fiscalYears = await this.prisma.tenant.fiscalYear.findMany({ where: { year: { in: years } }, select: { year: true, endDate: true } });
    const endOf = new Map(fiscalYears.map((row) => [String(row.year), dayOf(row.endDate)]));
    const items: TaxCalendarItem[] = [];
    for (const year of years) {
      const periods = [...Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`), String(year)];
      for (const period of periods) {
        for (const form of TAX_FORMS) {
          if (!isTaxPeriodOf(form, period)) continue;
          const end = form === 'F500' ? (endOf.get(period) ?? `${period}-${context.fiscalYearEnd}`) : undefined;
          const dueDate = taxDueDate(form, period, context.nit, context.holidays, end);
          if (!dueDate) continue;
          const row = byKey.get(`${form}:${period}`);
          const status: TaxReturnStatus = row?.status ?? 'DRAFT';
          const due = taxDueState(status, dueDate, today, context.soonDays);
          items.push({ form, period, dueDate, status, state: due.state, days: due.days, amountToPay: row && row.status !== 'DRAFT' ? row.amountToPay.toFixed(2) : null, orderNumber: row?.orderNumber ?? null });
        }
      }
    }
    return items;
  }

  private async yearEnd(form: TaxForm, period: string, context: Context): Promise<string | undefined> {
    if (form !== 'F500') return undefined;
    const row = await this.prisma.tenant.fiscalYear.findFirst({ where: { year: Number(period) }, select: { endDate: true } });
    return row ? dayOf(row.endDate) : `${period}-${context.fiscalYearEnd}`;
  }

  private async context(requireNit = true): Promise<Context> {
    const companyId = this.cls.get('companyId');
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId }, select: { nit: true } }) : null;
    if (requireNit && (!company || nitLastDigit(company.nit) === null)) throw accountingErrors.taxCompanyNitMissing();
    const [holidays, soonDays, fiscalYearEnd] = await Promise.all([
      this.settings.get('accounting.taxHolidays'),
      this.settings.get('accounting.taxReminderDays'),
      this.settings.get('accounting.fiscalYearEnd'),
    ]);
    return { nit: company?.nit ?? '', holidays: parseTaxHolidays(holidays), soonDays, fiscalYearEnd };
  }
}
