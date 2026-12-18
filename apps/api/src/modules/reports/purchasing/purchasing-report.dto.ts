import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { exportQueryOf, ReportQueryDto } from '../common/report-query.dto';

/** Purchases by supplier: the shared range, branch and `compare`, plus one supplier to look at. */
export class PurchasesBySupplierQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ description: 'Only the purchases of one supplier' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

/** Goods to be received: a snapshot of the open orders, so only the branch and the supplier narrow it (the range does not). */
export class ToReceiveQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ description: 'Only the orders of one supplier' })
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

export class PurchasesBySupplierExportQueryDto extends exportQueryOf(PurchasesBySupplierQueryDto) {}
export class ToReceiveExportQueryDto extends exportQueryOf(ToReceiveQueryDto) {}
