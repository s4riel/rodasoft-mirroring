import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { TaxReturnFileRequest, TaxReturnPayRequest, TaxReturnReopenRequest, TaxReturnUpdateRequest } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { trim } from '../accounting-validation';

const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;
const POSITIVE_AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class TaxCalendarQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class IueAdjustmentDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description!: string;

  @ApiProperty()
  @Matches(AMOUNT)
  amount!: string;
}

export class TaxReturnUpdateDto implements TaxReturnUpdateRequest {
  @ApiPropertyOptional({ type: [IueAdjustmentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => IueAdjustmentDto)
  adjustments?: IueAdjustmentDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(POSITIVE_AMOUNT)
  manualAmount?: string;
}

export class TaxReturnFileDto implements TaxReturnFileRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  orderNumber!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class TaxReturnPayDto implements TaxReturnPayRequest {
  @ApiProperty()
  @Matches(DAY)
  date!: string;

  @ApiProperty()
  @Matches(POSITIVE_AMOUNT)
  amount!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentAccountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class TaxReturnReopenDto implements TaxReturnReopenRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class MonthQueryDto {
  @ApiProperty()
  @Matches(MONTH)
  month!: string;
}

export class WithholdingsQueryDto extends MonthQueryDto {}

export class BankingRiskQueryDto {
  @ApiProperty()
  @Matches(DAY)
  from!: string;

  @ApiProperty()
  @Matches(DAY)
  to!: string;
}

export class ExportQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  format?: string;
}

export class WithholdingsExportQueryDto extends MonthQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  format?: string;
}

export class BankingRiskExportQueryDto extends BankingRiskQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  format?: string;
}

export class WithholdingPreviewAllocationDto {
  @ApiProperty()
  @IsUUID()
  invoiceId!: string;

  @ApiProperty()
  @Matches(POSITIVE_AMOUNT)
  amount!: string;
}

export class WithholdingPreviewDto {
  @ApiProperty()
  @IsBoolean()
  assume!: boolean;

  @ApiProperty({ type: [WithholdingPreviewAllocationDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => WithholdingPreviewAllocationDto)
  allocations!: WithholdingPreviewAllocationDto[];
}
