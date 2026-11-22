import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PURCHASING_PAGE_SIZE_MAX,
  SUPPLIER_DOCUMENT_KINDS,
  SUPPLIER_DOCUMENT_NAME_MAX,
  SUPPLIER_NAME_MAX,
  SUPPLIER_ORIGINS,
  SUPPLIER_STATUSES,
  type Currency,
  type SupplierDocumentKind,
  type SupplierOrigin,
  type SupplierStatus,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An optional text typed in a form: blank means "none". */
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListSuppliersQueryDto {
  @ApiPropertyOptional({ description: 'Matches the code, the name or the NIT' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  q?: string;

  @ApiPropertyOptional({ enum: SUPPLIER_ORIGINS })
  @IsOptional()
  @IsIn([...SUPPLIER_ORIGINS])
  origin?: SupplierOrigin;

  @ApiPropertyOptional({ enum: ['BOB', 'USD'] })
  @IsOptional()
  @IsIn(['BOB', 'USD'])
  currency?: Currency;

  @ApiPropertyOptional({ description: '`ADVANCE`, or the days of the term (`0` = cash)' })
  @IsOptional()
  @Matches(/^(ADVANCE|\d{1,3})$/)
  condition?: string;

  @ApiPropertyOptional({ enum: SUPPLIER_STATUSES })
  @IsOptional()
  @IsIn([...SUPPLIER_STATUSES])
  status?: SupplierStatus;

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

export class VerifySupplierNitDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @MaxLength(20)
  nit!: string;
}

export class SupplierWriteDto {
  @ApiProperty({ maxLength: SUPPLIER_NAME_MAX })
  @Transform(trimmed)
  @IsString()
  @MaxLength(SUPPLIER_NAME_MAX * 2)
  name!: string;

  @ApiProperty({ enum: SUPPLIER_ORIGINS })
  @IsIn([...SUPPLIER_ORIGINS])
  origin!: SupplierOrigin;

  @ApiPropertyOptional({ description: 'Required for a domestic supplier; ignored for a foreign one' })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  nit?: string | null;

  @ApiPropertyOptional({ description: 'Required for a foreign supplier' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  countryId?: string | null;

  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  paymentTermDays!: number;

  @ApiPropertyOptional({ description: 'Percent as a decimal string, e.g. "50" or "12.50"' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(8)
  advancePercent?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  address?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'email must be an e-mail address' })
  email?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  contactName?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  categories?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

/** The text fields of the multipart upload of a supplier document. */
export class SupplierDocumentFieldsDto {
  @ApiProperty({ enum: SUPPLIER_DOCUMENT_KINDS })
  @IsIn([...SUPPLIER_DOCUMENT_KINDS])
  kind!: SupplierDocumentKind;

  @ApiPropertyOptional({ maxLength: SUPPLIER_DOCUMENT_NAME_MAX })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(SUPPLIER_DOCUMENT_NAME_MAX)
  name?: string;
}
