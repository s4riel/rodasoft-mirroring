import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  GOODS_RECEIPT_MAX_LINES,
  GOODS_RECEIPT_NOTES_MAX,
  GOODS_RECEIPT_STATUSES,
  PURCHASE_ORDER_MAX_QUANTITY,
  PURCHASING_PAGE_SIZE_MAX,
  type GoodsReceiptStatus,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListReceiptsQueryDto {
  @ApiPropertyOptional({ description: 'Matches the receipt number, the supplier name or the order number' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: GOODS_RECEIPT_STATUSES })
  @IsOptional()
  @IsIn([...GOODS_RECEIPT_STATUSES])
  status?: GoodsReceiptStatus;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: PURCHASING_PAGE_SIZE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PURCHASING_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class ReceiptFormQueryDto {
  @ApiProperty()
  @IsUUID()
  orderId!: string;
}

export class ReceiptLineDto {
  @ApiProperty()
  @IsUUID()
  orderItemId!: string;

  @ApiProperty({ minimum: 0, description: 'Pieces that arrived now' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PURCHASE_ORDER_MAX_QUANTITY)
  received!: number;
}

export class ReceiptWriteDto {
  @ApiProperty()
  @IsUUID()
  purchaseOrderId!: string;

  @ApiPropertyOptional({ maxLength: GOODS_RECEIPT_NOTES_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(GOODS_RECEIPT_NOTES_MAX)
  notes?: string | null;

  @ApiProperty({ type: [ReceiptLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(GOODS_RECEIPT_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines!: ReceiptLineDto[];
}
