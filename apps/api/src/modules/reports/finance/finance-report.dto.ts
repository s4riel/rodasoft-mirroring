import { ApiPropertyOptional } from '@nestjs/swagger';
import { CASH_FLOW_GRANULARITIES, type CashFlowGranularity } from '@rodasoft/domain';
import { IsIn, IsOptional } from 'class-validator';
import { exportQueryOf, ReportQueryDto } from '../common/report-query.dto';

export const AGING_SIDES = ['receivables', 'payables'] as const;
export type AgingSide = (typeof AGING_SIDES)[number];

export const GROSS_PROFIT_GROUPS = ['month', 'branch', 'category'] as const;
export type GrossProfitGroup = (typeof GROSS_PROFIT_GROUPS)[number];

/** Aging is a picture of today's balances: the range of the shared query only labels the file. */
export class AgingQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: AGING_SIDES, default: 'receivables' })
  @IsOptional()
  @IsIn(AGING_SIDES)
  side?: AgingSide;
}

export class CashFlowQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: CASH_FLOW_GRANULARITIES, default: 'month' })
  @IsOptional()
  @IsIn(CASH_FLOW_GRANULARITIES)
  granularity?: CashFlowGranularity;
}

export class GrossProfitQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: GROSS_PROFIT_GROUPS, default: 'month' })
  @IsOptional()
  @IsIn(GROSS_PROFIT_GROUPS)
  groupBy?: GrossProfitGroup;
}

export class AgingExportQueryDto extends exportQueryOf(AgingQueryDto) {}
export class CashFlowExportQueryDto extends exportQueryOf(CashFlowQueryDto) {}
export class GrossProfitExportQueryDto extends exportQueryOf(GrossProfitQueryDto) {}
