import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { ReportExportQueryDto, ReportQueryDto } from '../common/report-query.dto';

export const SALES_GROUPS = ['branch', 'seller', 'product', 'brand', 'sector', 'customer'] as const;
export type SalesGroup = (typeof SALES_GROUPS)[number];
export const SALE_ORIGINS = ['POS', 'ORDER'] as const;
export type SaleOriginFilter = (typeof SALE_ORIGINS)[number];

export class SalesSummaryQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: SALES_GROUPS, default: 'branch' })
  @IsOptional()
  @IsIn(SALES_GROUPS)
  groupBy?: SalesGroup;

  @ApiPropertyOptional({ enum: SALE_ORIGINS, description: 'POS or the dispatch of an order (HU-VEN-20)' })
  @IsOptional()
  @IsIn(SALE_ORIGINS)
  origin?: SaleOriginFilter;
}

export class SalesSummaryExportQueryDto extends ReportExportQueryDto {
  @ApiPropertyOptional({ enum: SALES_GROUPS, default: 'branch' })
  @IsOptional()
  @IsIn(SALES_GROUPS)
  groupBy?: SalesGroup;

  @ApiPropertyOptional({ enum: SALE_ORIGINS })
  @IsOptional()
  @IsIn(SALE_ORIGINS)
  origin?: SaleOriginFilter;
}

/** Payment methods, branch × month and the daily report only take the shared filters plus the origin. */
export class SalesOriginQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: SALE_ORIGINS })
  @IsOptional()
  @IsIn(SALE_ORIGINS)
  origin?: SaleOriginFilter;
}

export class SalesOriginExportQueryDto extends ReportExportQueryDto {
  @ApiPropertyOptional({ enum: SALE_ORIGINS })
  @IsOptional()
  @IsIn(SALE_ORIGINS)
  origin?: SaleOriginFilter;
}
