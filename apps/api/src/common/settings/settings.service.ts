import { Injectable } from '@nestjs/common';
import { COST_SCALE, Decimal, type CompanySettingKey, type CompanySettings, laPazToday, settingOrDefault } from '@rodasoft/domain';
import { PrismaService, type TenantTransaction } from '../prisma/prisma.service';

/** Tenant-scoped client, or the tenant-scoped client of a transaction. */
type SettingsDb = { companySetting: TenantTransaction['companySetting'] };
type RateDb = SettingsDb & { exchangeRate: TenantTransaction['exchangeRate'] };

/**
 * Reads the per-company settings (HU-INV-06). Always returns a value: a missing row falls back to the typed default.
 * Reads go through the tenant client, so a company never sees another company's settings. Pass the `tx` of a business
 * transaction to read inside it.
 */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get<K extends CompanySettingKey>(key: K, db: SettingsDb = this.prisma.tenant): Promise<CompanySettings[K]> {
    const row = await db.companySetting.findFirst({ where: { key }, select: { value: true } });
    return settingOrDefault(key, row?.value);
  }

  /**
   * Bs per USD that applies today (HU-CFG-03): the last rate registered on or before today in Accounting (`ExchangeRate`, the single
   * source), or `purchasing.usdExchangeRate` when the company registered none. Scale 4, as a decimal string.
   */
  async usdRate(db: RateDb = this.prisma.tenant, day: string = laPazToday(new Date())): Promise<string> {
    const row = await db.exchangeRate.findFirst({ where: { currency: 'USD', date: { lte: new Date(`${day}T00:00:00.000Z`) } }, orderBy: { date: 'desc' }, select: { rate: true } });
    if (row) return Decimal.of(row.rate.toString(), COST_SCALE).toString();
    return Decimal.of(await this.get('purchasing.usdExchangeRate', db), COST_SCALE).toString();
  }
}
