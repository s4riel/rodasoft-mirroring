import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { AccountingPeriodItem, FiscalYearItem } from '@rodasoft/domain';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, fiscalYearIdPipe } from '../accounting-validation';
import { FiscalYearsService } from './fiscal-years.service';

class CreateFiscalYearDto {
  /** Defaults to the year after the last one. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(2200)
  year?: number;
}

/** HU-CON-08 · Fiscal years and their monthly periods. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/fiscal-years')
export class FiscalYearsController {
  constructor(private readonly years: FiscalYearsService) {}

  @Get()
  @RequireAnyPermission('accounting.settings.manage', 'accounting.entries.view')
  list(): Promise<FiscalYearItem[]> {
    return this.years.list();
  }

  @Get(':id/periods')
  @RequireAnyPermission('accounting.settings.manage', 'accounting.entries.view')
  periods(@Param('id', fiscalYearIdPipe) id: string): Promise<AccountingPeriodItem[]> {
    return this.years.periods(id);
  }

  @Post()
  @RequirePermissions('accounting.settings.manage')
  create(@Body(accountingBodyPipe) body: CreateFiscalYearDto): Promise<FiscalYearItem> {
    return this.years.create(body.year);
  }
}
