import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  COLLECTION_TENDER_METHODS,
  RECEIVABLES_PAGE_SIZE_MAX,
  STORE_CREDIT_REFUND_METHODS,
  type AgingQuery,
  type CancelRequest,
  type CollectionTenderInput,
  type CollectionTenderMethod,
  type CollectionWriteRequest,
  type ReceivablesQuery,
  type StatementEmailRequest,
  type StoreCreditRefundMethod,
  type StoreCreditRefundRequest,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { trim } from '../accounting-validation';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const COLLECTION_MAX_LINES = 200;
export const CANCEL_REASON_MIN = 10;
export const CANCEL_REASON_MAX = 500;

export class ReceivablesQueryDto implements ReceivablesQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ['open', 'overdue'] })
  @IsOptional()
  @IsIn(['open', 'overdue'])
  status?: 'open' | 'overdue';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(RECEIVABLES_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class AgingQueryDto implements AgingQuery {
  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY)
  asOf?: string;
}

export class AgingExportQueryDto extends AgingQueryDto {
  /** Only `xlsx`; checked by the service so that another one answers `FORMAT_INVALID`. */
  @ApiProperty({ enum: ['xlsx'] })
  @IsString()
  format!: string;
}

export class CollectionsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  to?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(RECEIVABLES_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class CollectionTenderDto implements CollectionTenderInput {
  @ApiProperty({ enum: COLLECTION_TENDER_METHODS })
  @IsIn(COLLECTION_TENDER_METHODS)
  method!: CollectionTenderMethod;

  @ApiProperty({ example: '100.00' })
  @Matches(AMOUNT)
  amount!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentAccountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  reference?: string;
}

export class CollectionAllocationDto {
  @ApiProperty({ description: 'The id of an open item: a credit sale payment or a line of the opening entry' })
  @IsUUID()
  itemId!: string;

  @ApiProperty({ example: '100.00' })
  @Matches(AMOUNT)
  amount!: string;
}

export class CollectionWriteDto implements CollectionWriteRequest {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiProperty({ example: '2026-12-08' })
  @Matches(DAY)
  date!: string;

  @ApiProperty({ type: [CollectionTenderDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => CollectionTenderDto)
  tenders!: CollectionTenderDto[];

  @ApiProperty({ type: [CollectionAllocationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COLLECTION_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CollectionAllocationDto)
  allocations!: CollectionAllocationDto[];
}

export class CancelDto implements CancelRequest {
  @ApiProperty({ minLength: CANCEL_REASON_MIN, maxLength: CANCEL_REASON_MAX })
  @Transform(trim)
  @IsString()
  @MaxLength(CANCEL_REASON_MAX)
  reason!: string;

  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

export class StatementQueryDto {
  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY)
  to?: string;
}

export class StatementEmailDto implements StatementEmailRequest {
  @ApiPropertyOptional({ description: 'Defaults to the e-mail of the customer' })
  @IsOptional()
  @Transform(trim)
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  to?: string;
}

export class StoreCreditRefundDto implements StoreCreditRefundRequest {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiProperty({ example: '2026-12-08' })
  @Matches(DAY)
  date!: string;

  @ApiProperty({ example: '40.00' })
  @Matches(AMOUNT)
  amount!: string;

  @ApiProperty({ enum: STORE_CREDIT_REFUND_METHODS })
  @IsIn(STORE_CREDIT_REFUND_METHODS)
  method!: StoreCreditRefundMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentAccountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  reference?: string;
}
