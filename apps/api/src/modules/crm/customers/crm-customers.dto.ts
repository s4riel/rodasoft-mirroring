import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CrmCustomerListQuery, SaveContactInput, SaveCrmCustomerInput, SetCreditInput, CrmCreditListQuery, CustomerDiscountType } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { blankToNull, DECIMAL, ISO_DAY, trim } from '../crm-validation';

const DOCUMENT_TYPES = [1, 2, 3, 4, 5];
const DISCOUNT_TYPES = ['NONE', 'PERCENT', 'AMOUNT'];

export class CrmCustomerListQueryDto implements CrmCustomerListQuery {
  @ApiPropertyOptional({ description: 'Name, NIT or code' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sectorId?: string;

  @ApiPropertyOptional({ description: 'CASH, UNTIL or a number of days' })
  @IsOptional()
  @Matches(/^(CASH|UNTIL|\d{1,3})$/)
  term?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE', 'ALL'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'ALL'])
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';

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

export class CrmCreditListQueryDto implements CrmCreditListQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^(CASH|UNTIL|\d{1,3})$/)
  term?: string;

  @ApiPropertyOptional({ enum: ['CASH', 'UP_TO_DATE', 'OVERDUE'] })
  @IsOptional()
  @IsIn(['CASH', 'UP_TO_DATE', 'OVERDUE'])
  status?: 'CASH' | 'UP_TO_DATE' | 'OVERDUE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sellerId?: string;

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

export class SaveCrmCustomerDto implements SaveCrmCustomerInput {
  @ApiProperty({ description: 'Razón social' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiProperty({ example: 5, description: '1 CI, 2 CEX, 3 PAS, 4 OD, 5 NIT' })
  @IsInt()
  @IsIn(DOCUMENT_TYPES)
  documentType!: number;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  documentNumber!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(5)
  complement?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsEmail()
  @MaxLength(150)
  email?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(80)
  city?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(200)
  address?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  sectorId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional({ enum: DISCOUNT_TYPES, description: 'Only with crm.credit.approve' })
  @IsOptional()
  @IsIn(DISCOUNT_TYPES)
  discountType?: CustomerDiscountType;

  @ApiPropertyOptional({ example: '10.00', description: 'Only with crm.credit.approve' })
  @IsOptional()
  @Transform(trim)
  @Matches(DECIMAL)
  discountValue?: string;

  @ApiPropertyOptional({ description: '`updatedAt` of the record the form was loaded from' })
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class SetCreditDto implements SetCreditInput {
  @ApiProperty({ enum: ['CASH', 'DAYS', 'UNTIL'] })
  @IsIn(['CASH', 'DAYS', 'UNTIL'])
  mode!: 'CASH' | 'DAYS' | 'UNTIL';

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  termDays?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-31' })
  @IsOptional()
  @Matches(ISO_DAY)
  until?: string | null;

  @ApiProperty({ enum: DISCOUNT_TYPES })
  @IsIn(DISCOUNT_TYPES)
  discountType!: CustomerDiscountType;

  @ApiProperty({ example: '5.00' })
  @Transform(trim)
  @Matches(DECIMAL)
  discountValue!: string;

  @ApiProperty({ description: 'Motivo del cambio' })
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class SaveContactDto implements SaveContactInput {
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
  @MaxLength(80)
  role?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(30)
  whatsapp?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsEmail()
  @MaxLength(150)
  email?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

export class PagedQueryDto {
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
