import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ASSET_ACQUISITION_SOURCES,
  ASSET_PAGE_SIZE_MAX,
  DISPOSAL_KINDS,
  FIXED_ASSET_STATUSES,
  type AssetAcquisitionSource,
  type AssetCategoryWriteRequest,
  type AssetDisposalRequest,
  type DepreciationRunCancelRequest,
  type DepreciationRunWriteRequest,
  type DisposalKind,
  type FixedAssetStatus,
  type FixedAssetUpdateRequest,
  type FixedAssetWriteRequest,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { blankToNull, trim } from '../accounting-validation';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const RATE = /^\d{1,3}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class AssetCategoryDto implements AssetCategoryWriteRequest {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Z0-9_]{2,20}$/)
  code?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  usefulLifeYears!: number | null;

  @ApiProperty()
  @Matches(RATE)
  ratePercent!: string;

  @ApiProperty()
  @IsBoolean()
  depreciable!: boolean;

  @ApiProperty()
  @IsUUID()
  assetAccountId!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  accumulatedAccountId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  expenseAccountId?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}

export class FixedAssetDto implements FixedAssetWriteRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiProperty()
  @IsUUID()
  branchId!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  costCenterId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(120)
  responsibleName?: string | null;

  @ApiProperty({ enum: ASSET_ACQUISITION_SOURCES })
  @IsIn(ASSET_ACQUISITION_SOURCES)
  acquisitionSource!: AssetAcquisitionSource;

  @ApiProperty()
  @Matches(DAY)
  acquisitionDate!: string;

  @ApiProperty()
  @Matches(AMOUNT)
  acquisitionValue!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(AMOUNT)
  residualValue?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  purchaseInvoiceId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  counterAccountId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(AMOUNT)
  accumulatedAtStart?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(DAY)
  accumulatedAsOf?: string | null;
}

export class FixedAssetUpdateDto implements FixedAssetUpdateRequest {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  costCenterId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(120)
  responsibleName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}

export class AssetDisposalDto implements AssetDisposalRequest {
  @ApiProperty({ enum: DISPOSAL_KINDS })
  @IsIn(DISPOSAL_KINDS)
  kind!: DisposalKind;

  @ApiProperty()
  @Matches(DAY)
  date!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(600)
  reason!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(AMOUNT)
  price?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  counterAccountId?: string | null;
}

export class FixedAssetsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: FIXED_ASSET_STATUSES })
  @IsOptional()
  @IsIn(FIXED_ASSET_STATUSES)
  status?: FixedAssetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;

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
  @Max(ASSET_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class AssetCategoriesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}

export class DepreciationPeriodQueryDto {
  @ApiProperty()
  @Matches(PERIOD)
  period!: string;
}

export class DepreciationRunDto implements DepreciationRunWriteRequest {
  @ApiProperty()
  @Matches(PERIOD)
  period!: string;
}

export class DepreciationRunCancelDto implements DepreciationRunCancelRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(600)
  reason!: string;
}
