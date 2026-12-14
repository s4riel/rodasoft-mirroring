import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PAYABLE_STATUSES,
  PURCHASING_PAGE_SIZE_MAX,
  SUPPLIER_PAYMENT_MAX_ALLOCATIONS,
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_REFERENCE_MAX,
  type Currency,
  type PayableStatus,
  type SupplierPaymentMethod,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListPayablesQueryDto {
  @ApiPropertyOptional({ description: 'Matches the invoice number or the supplier name' })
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

  @ApiPropertyOptional({ enum: PAYABLE_STATUSES })
  @IsOptional()
  @IsIn([...PAYABLE_STATUSES])
  status?: PayableStatus;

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

export class PaymentFormQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

export class PaymentAllocationDto {
  @ApiProperty()
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({ description: 'Decimal string with up to two decimals' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'amount must be a decimal amount with up to two decimals' })
  amount!: string;
}

export class PaymentWriteDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  date!: string;

  @ApiProperty()
  @IsUUID()
  paymentAccountId!: string;

  @ApiProperty({ enum: SUPPLIER_PAYMENT_METHODS })
  @IsIn([...SUPPLIER_PAYMENT_METHODS])
  method!: SupplierPaymentMethod;

  @ApiPropertyOptional({ maxLength: SUPPLIER_PAYMENT_REFERENCE_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(SUPPLIER_PAYMENT_REFERENCE_MAX)
  reference?: string | null;

  @ApiProperty({ type: [PaymentAllocationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUPPLIER_PAYMENT_MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  allocations!: PaymentAllocationDto[];

  @ApiProperty({ description: 'true schedules the payment: it lowers no balance until it is paid' })
  @IsBoolean()
  schedule!: boolean;

  @ApiPropertyOptional({ description: 'The company assumes the withholding of the purchases without invoice: the supplier gets the whole amount' })
  @IsOptional()
  @IsBoolean()
  assumeWithholding?: boolean;
}

export class WithholdingPreviewDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiProperty()
  @IsBoolean()
  assume!: boolean;

  @ApiProperty({ type: [PaymentAllocationDto] })
  @IsArray()
  @ArrayMaxSize(SUPPLIER_PAYMENT_MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  allocations!: PaymentAllocationDto[];
}

export class PaymentCommandDto {
  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}
