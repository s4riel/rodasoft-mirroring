import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SALES_DOCUMENT_PAGE_SIZE_MAX, WEB_PAYMENT_STATUSES, WEB_REJECTION_REASON_MAX, WEB_ORDER_EXPIRY_HOURS_MAX, type WebPaymentStatus } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** an empty text field means "no value" */
const emptyAsNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

export class ListWebOrdersQueryDto {
  @ApiPropertyOptional({ enum: WEB_PAYMENT_STATUSES })
  @IsOptional()
  @IsIn(WEB_PAYMENT_STATUSES)
  status?: WebPaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(SALES_DOCUMENT_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class ConfirmPaymentDto {
  @ApiPropertyOptional({ description: 'Bank operation number' })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(60)
  reference?: string | null;
}

export class RejectPaymentDto {
  @ApiProperty({ description: 'Shown to the buyer' })
  @Transform(trimmed)
  @IsString()
  @MinLength(3)
  @MaxLength(WEB_REJECTION_REASON_MAX)
  reason!: string;
}

export class ShippingZoneDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  city!: string;

  @ApiProperty({ nullable: true, type: String, description: 'null = to be coordinated' })
  @ValidateIf((_, value) => value !== null)
  @Matches(AMOUNT)
  cost!: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(200)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class PickupPointDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(120)
  openingHours?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(300)
  instructions?: string | null;
}

export class PaymentSettingsDto {
  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(80)
  bankName?: string | null;

  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(120)
  accountHolder?: string | null;

  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(40)
  accountNumber?: string | null;

  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(40)
  accountType?: string | null;

  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(20)
  holderDocument?: string | null;

  @ApiProperty({ nullable: true })
  @IsOptional()
  @Transform(emptyAsNull)
  @IsString()
  @MaxLength(500)
  instructions?: string | null;

  @ApiProperty()
  @IsBoolean()
  qrEnabled!: boolean;

  @ApiProperty()
  @IsBoolean()
  transferEnabled!: boolean;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(WEB_ORDER_EXPIRY_HOURS_MAX)
  expiryHours!: number;
}
