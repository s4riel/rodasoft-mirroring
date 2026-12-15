import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KeysetQueryDto } from '../../../common/pagination/keyset-query.dto';
import {
  ENTRY_GLOSS_MAX,
  ENTRY_ORIGINS,
  ENTRY_STATUSES,
  ENTRY_TYPES,
  LINE_GLOSS_MAX,
  PARTY_TYPES,
  REVERSAL_REASON_MAX,
  type EntryLineInput,
  type EntryListQuery,
  type ReverseEntryInput,
  type SaveEntryInput,
  type VoidEntryInput,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { blankToNull, trim } from '../accounting-validation';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const RATE = /^\d{1,10}(\.\d{1,4})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const ENTRY_MAX_LINES = 500;

export class EntryLineDto implements EntryLineInput {
  @ApiProperty()
  @IsUUID()
  accountId!: string;

  @ApiProperty({ example: '100.00' })
  @Matches(AMOUNT)
  debit!: string;

  @ApiProperty({ example: '0.00' })
  @Matches(AMOUNT)
  credit!: string;

  @ApiPropertyOptional({ enum: ['BOB', 'USD'] })
  @IsOptional()
  @IsIn(['BOB', 'USD'])
  currency?: 'BOB' | 'USD';

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Matches(AMOUNT)
  foreignAmount?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Matches(RATE)
  exchangeRate?: string | null;

  @ApiPropertyOptional({ enum: PARTY_TYPES, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(PARTY_TYPES)
  partyType?: (typeof PARTY_TYPES)[number] | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  partyId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  costCenterId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  bankAccountId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(LINE_GLOSS_MAX)
  gloss?: string | null;
}

export class SaveEntryDto implements SaveEntryInput {
  @ApiProperty({ enum: ENTRY_TYPES })
  @IsIn(ENTRY_TYPES)
  type!: (typeof ENTRY_TYPES)[number];

  @ApiProperty({ example: '2026-12-02' })
  @Matches(DAY)
  date!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTRY_GLOSS_MAX)
  gloss!: string;

  @ApiProperty({ type: [EntryLineDto] })
  @IsArray()
  @ArrayMaxSize(ENTRY_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => EntryLineDto)
  lines!: EntryLineDto[];

  @ApiPropertyOptional({ description: 'The updatedAt of the entry that was read (required to update)' })
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}

export class ReverseEntryDto implements ReverseEntryInput {
  @ApiPropertyOptional({ example: '2026-12-02', description: 'Defaults to today' })
  @IsOptional()
  @Matches(DAY)
  date?: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(REVERSAL_REASON_MAX)
  reason!: string;
}

export class VoidEntryDto implements VoidEntryInput {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(REVERSAL_REASON_MAX)
  reason?: string;
}

export class EntryListQueryDto extends KeysetQueryDto implements EntryListQuery {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY)
  to?: string;

  @ApiPropertyOptional({ enum: ENTRY_TYPES })
  @IsOptional()
  @IsIn(ENTRY_TYPES)
  type?: (typeof ENTRY_TYPES)[number];

  @ApiPropertyOptional({ enum: ENTRY_STATUSES })
  @IsOptional()
  @IsIn(ENTRY_STATUSES)
  status?: (typeof ENTRY_STATUSES)[number];

  @ApiPropertyOptional({ enum: ENTRY_ORIGINS })
  @IsOptional()
  @IsIn(ENTRY_ORIGINS)
  origin?: (typeof ENTRY_ORIGINS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiPropertyOptional({ enum: PARTY_TYPES })
  @IsOptional()
  @IsIn(PARTY_TYPES)
  partyType?: (typeof PARTY_TYPES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class ExportQueryDto extends EntryListQueryDto {
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsIn(['xlsx', 'pdf'])
  format!: 'xlsx' | 'pdf';
}
