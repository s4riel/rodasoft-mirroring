import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { exportQueryOf, ReportQueryDto } from '../common/report-query.dto';

export const VALUATION_GROUPS = ['product', 'warehouse', 'category', 'brand'] as const;
export type ValuationGroup = (typeof VALUATION_GROUPS)[number];

/** Filters shared by the inventory reports: the branch comes from the shared query; these narrow it further. */
export class InventoryQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ description: 'One warehouse (it must belong to a branch the user may see)' })
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ description: 'A category; its sub-categories are included' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class ValuationQueryDto extends InventoryQueryDto {
  @ApiPropertyOptional({ enum: VALUATION_GROUPS, default: 'warehouse' })
  @IsOptional()
  @IsIn(VALUATION_GROUPS)
  groupBy?: ValuationGroup;
}

export class NoMovementQueryDto extends InventoryQueryDto {
  @ApiPropertyOptional({ default: 90, description: 'Days without any movement' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  days?: number;
}

export class InventoryExportQueryDto extends exportQueryOf(InventoryQueryDto) {}
export class ValuationExportQueryDto extends exportQueryOf(ValuationQueryDto) {}
export class NoMovementExportQueryDto extends exportQueryOf(NoMovementQueryDto) {}
