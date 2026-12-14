import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { CloseRequest, MonthCloseDetail, MonthCloseListResponse, ReopenRequest } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe, trim } from '../accounting-validation';
import { ClosingsService } from './closings.service';

class ClosingsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fiscalYearId?: string;
}

class CloseDto implements CloseRequest {
  @ApiProperty()
  @IsString()
  expectedUpdatedAt!: string;
}

class ReopenDto implements ReopenRequest {
  /** Judged in the service so a missing or short reason answers with its own code. */
  @ApiProperty()
  @Transform(trim)
  @IsOptional()
  @IsString()
  reason!: string;

  @ApiProperty()
  @IsString()
  expectedUpdatedAt!: string;
}

/** HU-CON-06 · Monthly close. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/closings')
export class ClosingsController {
  constructor(private readonly closings: ClosingsService) {}

  @Get()
  @RequireAnyPermission('accounting.entries.view', 'accounting.closings.manage')
  list(@Query(accountingFilterPipe) query: ClosingsQueryDto): Promise<MonthCloseListResponse> {
    return this.closings.list(query.fiscalYearId);
  }

  @Get(':period')
  @RequireAnyPermission('accounting.entries.view', 'accounting.closings.manage')
  detail(@Param('period') period: string): Promise<MonthCloseDetail> {
    return this.closings.detail(period);
  }

  @Post(':period/close')
  @HttpCode(200)
  @RequirePermissions('accounting.closings.manage')
  close(@Param('period') period: string, @Body(accountingBodyPipe) body: CloseDto): Promise<MonthCloseDetail> {
    return this.closings.close(period, body.expectedUpdatedAt);
  }

  @Post(':period/reopen')
  @HttpCode(200)
  @RequirePermissions('accounting.closings.manage')
  reopen(@Param('period') period: string, @Body(accountingBodyPipe) body: ReopenDto): Promise<MonthCloseDetail> {
    return this.closings.reopen(period, body.reason, body.expectedUpdatedAt);
  }
}
