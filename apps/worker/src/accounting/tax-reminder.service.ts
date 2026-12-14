import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TAX_FORMS, TAX_FORM_LABELS, isTaxPeriodOf, laPazToday, parseTaxHolidays, taxDaysBetween, taxDueDate, type TaxForm } from '@rodasoft/domain';
import { PrismaService } from '../common/prisma.service';

/** Settings the reminder reads, with the value used when the company never set one. */
const SETTING_KEYS = ['accounting.taxHolidays', 'accounting.taxReminderDays', 'accounting.fiscalYearEnd'] as const;
const DEFAULT_REMINDER_DAYS = 3;
const PERMISSION = 'accounting.taxes.manage';

/**
 * HU-CON-24 · the e-mail reminder of the tax obligations. Every morning (La Paz) it looks, for each company with a NIT, for the obligations whose due
 * date is within `accounting.taxReminderDays` days and that are not filed yet, and writes one `tax.reminder` outbox event per user who can manage taxes.
 * `tax_reminders (company, form, period)` is unique, so a second run, or two workers, send nothing twice.
 */
@Injectable()
export class TaxReminderService {
  private readonly logger = new Logger(TaxReminderService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 7 * * *', { timeZone: 'America/La_Paz' })
  async run(): Promise<void> {
    try {
      await this.remindDue(new Date());
    } catch (err) {
      this.logger.error('Error sending the tax reminders', err as Error);
    }
  }

  /** Writes the reminders that are due today; returns how many obligations were reminded. */
  async remindDue(now: Date): Promise<number> {
    const today = laPazToday(now);
    const year = Number(today.slice(0, 4));
    const companies = await this.prisma.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true, nit: true } });
    let total = 0;
    for (const company of companies) {
      if (!company.nit) continue;
      try {
        total += await this.remindCompany(company.id, company.nit, today, year);
      } catch (err) {
        this.logger.error(`Error sending the tax reminders of company ${company.id}`, err as Error);
      }
    }
    return total;
  }

  private async remindCompany(companyId: string, nit: string, today: string, year: number): Promise<number> {
    const settings = await this.prisma.companySetting.findMany({ where: { companyId, key: { in: [...SETTING_KEYS] } }, select: { key: true, value: true } });
    const setting = (key: (typeof SETTING_KEYS)[number]): unknown => settings.find((row) => row.key === key)?.value;
    const holidays = parseTaxHolidays(typeof setting('accounting.taxHolidays') === 'string' ? (setting('accounting.taxHolidays') as string) : '');
    const days = Number(setting('accounting.taxReminderDays') ?? DEFAULT_REMINDER_DAYS);
    const fiscalYearEnd = typeof setting('accounting.fiscalYearEnd') === 'string' ? (setting('accounting.fiscalYearEnd') as string) : '12-31';
    const soon = Number.isFinite(days) && days >= 0 ? days : DEFAULT_REMINDER_DAYS;

    const periods = [year - 1, year].flatMap((y) => [...Array.from({ length: 12 }, (_, index) => `${y}-${String(index + 1).padStart(2, '0')}`), String(y)]);
    const returns = await this.prisma.taxReturn.findMany({ where: { companyId, period: { startsWith: String(year - 1) } }, select: { form: true, period: true, status: true } });
    const returns2 = await this.prisma.taxReturn.findMany({ where: { companyId, period: { startsWith: String(year) } }, select: { form: true, period: true, status: true } });
    const done = new Set([...returns, ...returns2].filter((row) => row.status !== 'DRAFT').map((row) => `${row.form}:${row.period}`));
    const years = await this.prisma.fiscalYear.findMany({ where: { companyId, year: { in: [year - 1, year] } }, select: { year: true, endDate: true } });
    const yearEnd = new Map(years.map((row) => [String(row.year), row.endDate.toISOString().slice(0, 10)]));

    const due: { form: TaxForm; period: string; dueDate: string }[] = [];
    for (const period of periods) {
      for (const form of TAX_FORMS) {
        if (!isTaxPeriodOf(form, period) || done.has(`${form}:${period}`)) continue;
        const end = form === 'F500' ? (yearEnd.get(period) ?? `${period}-${fiscalYearEnd}`) : undefined;
        const dueDate = taxDueDate(form, period, nit, holidays, end);
        if (!dueDate) continue;
        const left = taxDaysBetween(today, dueDate);
        if (left >= 0 && left <= soon) due.push({ form, period, dueDate });
      }
    }
    if (due.length === 0) return 0;

    const recipients = await this.prisma.membership.findMany({
      where: { companyId, status: 'ACTIVE', user: { status: 'ACTIVE' }, role: { permissions: { some: { permissionKey: PERMISSION } } } },
      select: { user: { select: { id: true, name: true, email: true } } },
    });
    // a company with nobody to tell keeps its reminders for the day somebody can receive them
    if (recipients.length === 0) return 0;
    let reminded = 0;
    for (const item of due) {
      // the unique key is the lock and the e-mails go in the same transaction: a crash cannot consume a reminder nobody was told about
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.taxReminder.createMany({ data: [{ companyId, form: item.form, period: item.period, dueDate: new Date(`${item.dueDate}T00:00:00Z`) }], skipDuplicates: true });
        if (row.count === 0) return false;
        for (const { user } of recipients) {
          await tx.outboxEvent.create({
            data: {
              companyId,
              type: 'tax.reminder',
              idempotencyKey: `tax.reminder:${companyId}:${item.form}:${item.period}:${user.id}`,
              payload: { email: user.email, name: user.name, form: TAX_FORM_LABELS[item.form], period: item.period, dueDate: item.dueDate, days: taxDaysBetween(today, item.dueDate) },
            },
          });
        }
        return true;
      });
      if (created) reminded += 1;
    }
    return reminded;
  }
}
