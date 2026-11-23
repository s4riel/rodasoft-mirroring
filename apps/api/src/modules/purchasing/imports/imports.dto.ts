import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  APPORTIONMENT_BASES,
  APPORTIONMENT_SCOPES,
  COST_DECISIONS,
  IMPORT_COMMENT_MAX,
  IMPORT_COST_CONCEPT_MAX,
  IMPORT_COST_TYPES,
  IMPORT_COSTS_MAX,
  IMPORT_CUSTOMS_AGENT_MAX,
  IMPORT_DUI_MAX,
  IMPORT_FILE_STATUSES,
  PURCHASING_PAGE_SIZE_MAX,
  type ApportionmentBasis,
  type ApportionmentScope,
  type CostDecision,
  type Currency,
  type ImportCostType,
  type ImportFileStatus,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListImportsQueryDto {
  @ApiPropertyOptional({ description: 'Matches the file number or the order number' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ enum: IMPORT_FILE_STATUSES })
  @IsOptional()
  @IsIn([...IMPORT_FILE_STATUSES])
  status?: ImportFileStatus;

  @ApiPropertyOptional({ description: 'YYYY-MM' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'period must be YYYY-MM' })
  period?: string;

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

export class ImportCommandDto {
  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

export class ImportCostDto {
  @ApiProperty({ enum: IMPORT_COST_TYPES })
  @IsIn([...IMPORT_COST_TYPES])
  type!: ImportCostType;

  @ApiProperty({ maxLength: IMPORT_COST_CONCEPT_MAX })
  @Transform(trimmed)
  @IsString()
  @MaxLength(IMPORT_COST_CONCEPT_MAX)
  concept!: string;

  @ApiProperty({ enum: ['BOB', 'USD'] })
  @IsIn(['BOB', 'USD'])
  currency!: Currency;

  @ApiProperty({ description: 'Decimal string with up to two decimals' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'amount must be a decimal amount with up to two decimals' })
  amount!: string;

  @ApiProperty({ description: 'Bs per unit of the currency, up to four decimals; 1 for Bs' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^\d{1,6}(\.\d{1,4})?$/, { message: 'exchangeRate must be a decimal with up to four decimals' })
  exchangeRate!: string;
}

export class ImportCostsDto {
  @ApiProperty({ description: 'The customs declaration', maxLength: IMPORT_DUI_MAX })
  @Transform(trimmed)
  @IsString()
  @MaxLength(IMPORT_DUI_MAX)
  dui!: string;

  @ApiProperty({ maxLength: IMPORT_CUSTOMS_AGENT_MAX })
  @Transform(trimmed)
  @IsString()
  @MaxLength(IMPORT_CUSTOMS_AGENT_MAX)
  customsAgent!: string;

  @ApiProperty({ description: 'Bs per unit of the currency of the order' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^\d{1,6}(\.\d{1,4})?$/, { message: 'exchangeRate must be a decimal with up to four decimals' })
  exchangeRate!: string;

  @ApiProperty({ type: [ImportCostDto] })
  @IsArray()
  @ArrayMaxSize(IMPORT_COSTS_MAX)
  @ValidateNested({ each: true })
  @Type(() => ImportCostDto)
  costs!: ImportCostDto[];

  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

export class ApportionmentQueryDto {
  @ApiProperty({ enum: APPORTIONMENT_BASES })
  @IsIn([...APPORTIONMENT_BASES])
  basis!: ApportionmentBasis;

  @ApiProperty({ enum: APPORTIONMENT_SCOPES })
  @IsIn([...APPORTIONMENT_SCOPES])
  scope!: ApportionmentScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class ImportConfirmDto {
  @ApiProperty({ enum: APPORTIONMENT_BASES })
  @IsIn([...APPORTIONMENT_BASES])
  basis!: ApportionmentBasis;

  @ApiProperty({ enum: APPORTIONMENT_SCOPES })
  @IsIn([...APPORTIONMENT_SCOPES])
  scope!: ApportionmentScope;

  @ApiProperty()
  @IsUUID()
  branchId!: string;

  @ApiProperty({ enum: COST_DECISIONS })
  @IsIn([...COST_DECISIONS])
  decision!: CostDecision;

  @ApiPropertyOptional({ maxLength: IMPORT_COMMENT_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(IMPORT_COMMENT_MAX)
  comment?: string | null;

  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}
