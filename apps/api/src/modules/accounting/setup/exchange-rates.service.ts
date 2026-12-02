import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COST_SCALE, Decimal, laPazToday, type EffectiveExchangeRate, type ExchangeRateItem } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { dayOf, isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { loadUserNames } from '../../crm/crm-user-names';

const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
/** Nobody quotes a dollar at a billion: a typo is refused instead of poisoning every conversion. */
const MAX_RATE = Decimal.of('1000', COST_SCALE);

/**
 * The exchange rate of the dollar by day (HU-CON-09). The rate of a day is the last one registered on or before it; a company that registered none
 * uses `purchasing.usdExchangeRate` (6.96).
 */
@Injectable()
export class ExchangeRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async list(from?: string, to?: string): Promise<ExchangeRateItem[]> {
    if ((from && !isRealDay(from)) || (to && !isRealDay(to))) throw accountingErrors.exchangeRateDateInvalid();
    const rows = await this.prisma.tenant.exchangeRate.findMany({
      where: { currency: 'USD', ...(from || to ? { date: { ...(from ? { gte: asDate(from) } : {}), ...(to ? { lte: asDate(to) } : {}) } } : {}) },
      orderBy: { date: 'desc' },
      take: 400,
    });
    const names = await loadUserNames(this.prisma, rows.map((row) => row.createdById));
    return rows.map((row) => ({ date: dayOf(row.date), currency: 'USD' as const, rate: row.rate.toFixed(4), createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null }));
  }

  /** Registers (or corrects) the rate of a day. */
  async set(date: string, rate: string): Promise<ExchangeRateItem> {
    if (!isRealDay(date)) throw accountingErrors.exchangeRateDateInvalid();
    let value: Decimal;
    try {
      value = Decimal.of(rate, COST_SCALE);
    } catch {
      throw accountingErrors.exchangeRateInvalid();
    }
    if (value.units <= 0n || value.units > MAX_RATE.units) throw accountingErrors.exchangeRateInvalid();
    const companyId = this.cls.get('companyId') ?? '';
    const createdById = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.exchangeRate.findFirst({ where: { currency: 'USD', date: asDate(date) } });
      const row = await tx.exchangeRate.upsert({
        where: { companyId_currency_date: { companyId, currency: 'USD', date: asDate(date) } },
        update: { rate: value.toString(), createdById },
        create: { companyId, currency: 'USD', date: asDate(date), rate: value.toString(), createdById },
      });
      await this.audit.log(
        { action: 'accounting.exchange-rate.set', entity: 'ExchangeRate', entityId: row.id, before: current ? { date, rate: current.rate.toFixed(4) } : undefined, after: { date, rate: value.toString() } },
        tx as unknown as Prisma.TransactionClient,
      );
    });
    return (await this.list(date, date))[0] as ExchangeRateItem;
  }

  /** The rate that applies to a day (default: today in La Paz). */
  async effective(date?: string): Promise<EffectiveExchangeRate> {
    const day = date ?? laPazToday(new Date());
    if (!isRealDay(day)) throw accountingErrors.exchangeRateDateInvalid();
    const row = await this.prisma.tenant.exchangeRate.findFirst({ where: { currency: 'USD', date: { lte: asDate(day) } }, orderBy: { date: 'desc' } });
    if (row) return { date: day, currency: 'USD', rate: row.rate.toFixed(4), rateDate: dayOf(row.date), source: 'RATE' };
    const fallback = await this.settings.get('purchasing.usdExchangeRate');
    return { date: day, currency: 'USD', rate: Decimal.of(fallback, COST_SCALE).toString(), rateDate: null, source: 'SETTING' };
  }
}
