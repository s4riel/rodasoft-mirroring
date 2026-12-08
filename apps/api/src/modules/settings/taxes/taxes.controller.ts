import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type EffectiveExchangeRate, type ExchangeRateItem, type TaxesInfo } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../../accounting/accounting-validation';
import { ExchangeRatesService } from '../../accounting/setup/exchange-rates.service';
import { EffectiveRateQueryDto, ExchangeRateQueryDto, SetExchangeRateDto } from '../../accounting/setup/setup.dto';

/** IVA is 13 % by law (Ley 843); it is shown, never edited. */
const VAT_RATE = '13';

/**
 * HU-CFG-03 · Taxes and currencies. The exchange rate is the one of Accounting (`ExchangeRate`, HU-CON-09): this controller only gives it
 * to whoever holds `settings.taxes.manage`, without asking for accounting permissions.
 */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/taxes')
export class TaxesController {
  constructor(
    private readonly rates: ExchangeRatesService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  @Get()
  @RequirePermissions('settings.taxes.manage')
  async info(): Promise<TaxesInfo> {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: this.cls.get('companyId') ?? '' }, select: { currency: true } });
    return { baseCurrency: company.currency, vatRate: VAT_RATE, itRate: await this.settings.get('accounting.itRate') };
  }

  @Get('exchange-rates')
  @RequirePermissions('settings.taxes.manage')
  list(@Query(accountingFilterPipe) query: ExchangeRateQueryDto): Promise<ExchangeRateItem[]> {
    return this.rates.list(query.from, query.to);
  }

  @Get('exchange-rates/effective')
  @RequirePermissions('settings.taxes.manage')
  effective(@Query(accountingFilterPipe) query: EffectiveRateQueryDto): Promise<EffectiveExchangeRate> {
    return this.rates.effective(query.date);
  }

  @Put('exchange-rates/:date')
  @RequirePermissions('settings.taxes.manage')
  set(@Param('date') date: string, @Body(accountingBodyPipe) body: SetExchangeRateDto): Promise<ExchangeRateItem> {
    return this.rates.set(date, body.rate);
  }
}
