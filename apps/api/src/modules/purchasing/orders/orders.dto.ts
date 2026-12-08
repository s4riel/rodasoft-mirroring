import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ORDER_DECISION_COMMENT_MAX,
  ORDER_DECISIONS,
  PURCHASE_ORDER_EMAIL_MAX,
  PURCHASE_ORDER_MAX_LINES,
  PURCHASE_ORDER_MAX_QUANTITY,
  PURCHASE_ORDER_NOTES_MAX,
  PURCHASE_ORDER_SEND_VIAS,
  PURCHASE_ORDER_STATUSES,
  PURCHASING_PAGE_SIZE_MAX,
  type Currency,
  type OrderDecision,
  type PurchaseOrderSendVia,
  type PurchaseOrderStatus,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListOrdersQueryDto {
  @ApiPropertyOptional({ description: 'Matches the order number or the supplier name' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ enum: ['BOB', 'USD'] })
  @IsOptional()
  @IsIn(['BOB', 'USD'])
  currency?: Currency;

  @ApiPropertyOptional({ enum: PURCHASE_ORDER_STATUSES })
  @IsOptional()
  @IsIn([...PURCHASE_ORDER_STATUSES])
  status?: PurchaseOrderStatus;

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

export class OrderProductSearchQueryDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q!: string;

  @ApiProperty()
  @IsUUID()
  warehouseId!: string;
}

export class OrderLineDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PURCHASE_ORDER_MAX_QUANTITY)
  quantity!: number;

  @ApiProperty({ description: 'Decimal string with up to four decimals, in the currency of the order' })
  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,4})?$/, { message: 'unitCost must be a decimal amount with up to four decimals' })
  unitCost!: string;
}

export class OrderWriteDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiProperty({ enum: ['BOB', 'USD'] })
  @IsIn(['BOB', 'USD'])
  currency!: Currency;

  @ApiProperty()
  @IsUUID()
  branchId!: string;

  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  expectedAt!: string;

  @ApiPropertyOptional({ maxLength: PURCHASE_ORDER_NOTES_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(PURCHASE_ORDER_NOTES_MAX)
  notes?: string | null;

  @ApiProperty({ type: [OrderLineDto] })
  @IsArray()
  @ArrayMaxSize(PURCHASE_ORDER_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  lines!: OrderLineDto[];
}

/** The edit of a draft must say which version it read, so it can never overwrite somebody else's save. */
export class OrderUpdateDto extends OrderWriteDto {
  @ApiProperty({ description: 'The `updatedAt` the editor read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

/** CO-07: approve, query or reject. The comment is required for the last two; the domain rule `validateOrderDecision` checks it. */
export class OrderDecideDto {
  @ApiProperty({ enum: ORDER_DECISIONS })
  @IsIn([...ORDER_DECISIONS])
  decision!: OrderDecision;

  @ApiPropertyOptional({ maxLength: ORDER_DECISION_COMMENT_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(ORDER_DECISION_COMMENT_MAX)
  comment?: string | null;

  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

/** CO-08: how the order is sent. The e-mail defaults to the supplier's and may be changed. */
export class OrderSendDto {
  @ApiProperty({ enum: PURCHASE_ORDER_SEND_VIAS })
  @IsIn([...PURCHASE_ORDER_SEND_VIAS])
  via!: PurchaseOrderSendVia;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(PURCHASE_ORDER_EMAIL_MAX)
  email?: string | null;

  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

/** The body of the commands that guard against a stale read (submit, cancel). */
export class OrderCommandDto {
  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}
