import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CrmSegmentListQuery, SaveSegmentInput, SegmentExportQuery, SegmentRules } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { trim } from '../crm-validation';

export class CreditTermRuleDto {
  @ApiProperty({ enum: ['CASH', 'DAYS', 'UNTIL'] })
  @IsIn(['CASH', 'DAYS', 'UNTIL'])
  mode!: 'CASH' | 'DAYS' | 'UNTIL';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  days?: number;
}

export class SegmentRulesDto {
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== '')
  @IsUUID()
  sectorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsInt()
  lastPurchaseOverDays?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '5' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(10)
  minDiscountPercent?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @ValidateNested()
  @Type(() => CreditTermRuleDto)
  creditTerm?: CreditTermRuleDto | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined && value !== '')
  @IsUUID()
  assignedUserId?: string | null;
}

export class SaveSegmentDto implements SaveSegmentInput {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ type: SegmentRulesDto })
  @ValidateNested()
  @Type(() => SegmentRulesDto)
  rules!: SegmentRules;

  @ApiProperty({ enum: ['DRAFT', 'ACTIVE'] })
  @IsIn(['DRAFT', 'ACTIVE'])
  status!: 'DRAFT' | 'ACTIVE';
}

export class PreviewSegmentDto {
  @ApiProperty({ type: SegmentRulesDto })
  @ValidateNested()
  @Type(() => SegmentRulesDto)
  rules!: SegmentRules;
}

export class SegmentListQueryDto implements CrmSegmentListQuery {
  @ApiPropertyOptional({ enum: ['SECTOR', 'LAST_PURCHASE', 'DISCOUNT', 'CREDIT_TERM', 'SELLER'] })
  @IsOptional()
  @IsIn(['SECTOR', 'LAST_PURCHASE', 'DISCOUNT', 'CREDIT_TERM', 'SELLER'])
  rule?: 'SECTOR' | 'LAST_PURCHASE' | 'DISCOUNT' | 'CREDIT_TERM' | 'SELLER';

  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE'])
  status?: 'DRAFT' | 'ACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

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
  @Max(100)
  pageSize?: number;
}

export class SegmentExportQueryDto implements SegmentExportQuery {
  @ApiProperty({ enum: ['xlsx', 'csv'] })
  @IsIn(['xlsx', 'csv'])
  format!: 'xlsx' | 'csv';
}
