import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AccountMappingGroupItem, AccountMappingItem, CostCenterItem, EffectiveExchangeRate, ExchangeRateItem } from '@rodasoft/domain';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe, costCenterIdPipe } from '../accounting-validation';
import { CostCentersService } from './cost-centers.service';
import { ExchangeRatesService } from './exchange-rates.service';
import { MappingsService } from './mappings.service';
import { EffectiveRateQueryDto, ExchangeRateQueryDto, SaveCostCenterDto, SetExchangeRateDto, SetMappingDto, UpdateCostCenterDto } from './setup.dto';

/** HU-CON-09 · Accounting setup: the account of each posting role, the cost centers and the exchange rate. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class SetupController {
  constructor(
    private readonly mappings: MappingsService,
    private readonly costCenters: CostCentersService,
    private readonly rates: ExchangeRatesService,
  ) {}

  @Get('mappings')
  @RequirePermissions('accounting.settings.manage')
  listMappings(): Promise<AccountMappingGroupItem[]> {
    return this.mappings.list();
  }

  @Put('mappings/:role')
  @RequirePermissions('accounting.settings.manage')
  setMapping(@Param('role') role: string, @Body(accountingBodyPipe) body: SetMappingDto): Promise<AccountMappingItem> {
    return this.mappings.set(role, body.accountId);
  }

  @Get('cost-centers')
  @RequireAnyPermission('accounting.settings.manage', 'accounting.entries.view')
  listCostCenters(): Promise<CostCenterItem[]> {
    return this.costCenters.list();
  }

  @Post('cost-centers')
  @RequirePermissions('accounting.settings.manage')
  createCostCenter(@Body(accountingBodyPipe) body: SaveCostCenterDto): Promise<CostCenterItem> {
    return this.costCenters.create(body);
  }

  @Patch('cost-centers/:id')
  @RequirePermissions('accounting.settings.manage')
  updateCostCenter(@Param('id', costCenterIdPipe) id: string, @Body(accountingBodyPipe) body: UpdateCostCenterDto): Promise<CostCenterItem> {
    return this.costCenters.update(id, body);
  }

  @Delete('cost-centers/:id')
  @HttpCode(204)
  @RequirePermissions('accounting.settings.manage')
  async removeCostCenter(@Param('id', costCenterIdPipe) id: string): Promise<void> {
    await this.costCenters.remove(id);
  }

  @Get('exchange-rates')
  @RequirePermissions('accounting.settings.manage')
  listRates(@Query(accountingFilterPipe) query: ExchangeRateQueryDto): Promise<ExchangeRateItem[]> {
    return this.rates.list(query.from, query.to);
  }

  /** Declared before `:date` so "effective" is not read as a day. */
  @Get('exchange-rates/effective')
  @RequireAnyPermission('accounting.settings.manage', 'accounting.entries.view', 'accounting.accounts.view')
  effectiveRate(@Query(accountingFilterPipe) query: EffectiveRateQueryDto): Promise<EffectiveExchangeRate> {
    return this.rates.effective(query.date);
  }

  @Put('exchange-rates/:date')
  @RequirePermissions('accounting.settings.manage')
  setRate(@Param('date') date: string, @Body(accountingBodyPipe) body: SetExchangeRateDto): Promise<ExchangeRateItem> {
    return this.rates.set(date, body.rate);
  }
}
