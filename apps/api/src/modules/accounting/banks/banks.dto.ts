import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BANK_MOVEMENT_TYPES,
  BANK_PAGE_SIZE_MAX,
  BANK_VOUCHER_TYPES,
  POS_BANK_METHODS,
  type BankAccountWriteRequest,
  type BankCancelRequest,
  type BankCurrency,
  type BankMovementType,
  type AcceptSuggestionsRequest,
  type BankMovementWriteRequest,
  type BankVoucherType,
  type MatchRequest,
  type PosBankMethod,
  type ReconciliationCloseRequest,
  type ReconciliationReopenRequest,
  type StartReconciliationRequest,
  type StatementLineVoucherRequest,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { blankToNull, toBoolean, trim } from '../accounting-validation';

export const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
export const RATE = /^\d{1,6}(\.\d{1,4})?$/;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export class BankAccountDto implements BankAccountWriteRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  bankName!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  accountNumber!: string;

  @ApiProperty({ enum: ['BOB', 'USD'] })
  @IsIn(['BOB', 'USD'])
  currency!: BankCurrency;

  @ApiProperty({ enum: POS_BANK_METHODS, isArray: true })
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(POS_BANK_METHODS, { each: true })
  posMethods!: PosBankMethod[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ledgerAccountId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}

export class BankAccountsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}

export class BankBookQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DAY)
  to?: string;
}

export class BankMovementDto implements BankMovementWriteRequest {
  @ApiProperty({ enum: BANK_MOVEMENT_TYPES })
  @IsIn(BANK_MOVEMENT_TYPES)
  type!: BankMovementType;

  @ApiProperty()
  @IsUUID()
  bankAccountId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  counterBankAccountId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  fromCashShift?: boolean;

  @ApiProperty()
  @Matches(DAY)
  date!: string;

  @ApiProperty()
  @Matches(AMOUNT)
  amount!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(RATE)
  exchangeRate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  withItf?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(80)
  reference?: string | null;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  gloss!: string;
}

export class BankMovementsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  bankAccountId?: string;

  @ApiPropertyOptional({ enum: BANK_MOVEMENT_TYPES })
  @IsOptional()
  @IsIn(BANK_MOVEMENT_TYPES)
  type?: BankMovementType;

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
  @Max(BANK_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class BankCancelDto implements BankCancelRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(600)
  reason!: string;

  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

/** The mapping of the columns of a statement file; checked field by field by `isValidStatementTemplate`. */
export class StatementTemplateDto {
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  template!: Record<string, unknown>;
}

/** The fields that travel next to the file of a statement preview or import (multipart: everything is text). */
export class StatementUploadDto {
  @ApiProperty()
  @IsUUID()
  bankAccountId!: string;

  /** The mapping to use for this file (JSON text); omitted: the one saved in the account. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  template?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/)
  openingBalance?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/)
  closingBalance?: string;

  /** "El extracto no cuadra": import even if opening + lines ≠ closing. */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  confirmUnbalanced?: boolean;
}

export class StatementsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  bankAccountId?: string;
}

export class StartReconciliationDto implements StartReconciliationRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/)
  openingBalance!: string;
}

export class MatchDto implements MatchRequest {
  @ApiProperty({ isArray: true })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  statementLineIds!: string[];

  @ApiProperty({ isArray: true })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  journalLineIds!: string[];

  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

export class SuggestionDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  statementLineIds!: string[];

  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  journalLineIds!: string[];
}

export class AcceptSuggestionsDto implements AcceptSuggestionsRequest {
  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;

  @ApiPropertyOptional({ type: [SuggestionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SuggestionDto)
  suggestions?: SuggestionDto[];
}

export class ReconciliationCloseDto implements ReconciliationCloseRequest {
  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

export class ReconciliationReopenDto implements ReconciliationReopenRequest {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(600)
  reason!: string;

  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

export class StatementLineVoucherDto implements StatementLineVoucherRequest {
  @ApiProperty({ enum: BANK_VOUCHER_TYPES })
  @IsIn(BANK_VOUCHER_TYPES)
  type!: BankVoucherType;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  gloss?: string | null;

  @ApiProperty()
  @IsDateString()
  expectedUpdatedAt!: string;
}

export class ReconciliationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
