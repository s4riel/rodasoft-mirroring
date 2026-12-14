import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PURCHASE_INVOICE_AUTHORIZATION_MAX,
  PURCHASE_INVOICE_NOTES_MAX,
  PURCHASE_INVOICE_NUMBER_MAX,
  PURCHASE_INVOICE_STATUSES,
  PURCHASING_PAGE_SIZE_MAX,
  PURCHASE_DOCUMENT_KINDS,
  WITHHOLDING_KINDS,
  type Currency,
  type PurchaseDocumentKind,
  type WithholdingKind,
  type PurchaseInvoiceStatus,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ListInvoicesQueryDto {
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

  @ApiPropertyOptional({ description: 'YYYY-MM' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'period must be YYYY-MM' })
  period?: string;

  @ApiPropertyOptional({ enum: PURCHASE_INVOICE_STATUSES })
  @IsOptional()
  @IsIn([...PURCHASE_INVOICE_STATUSES])
  status?: PurchaseInvoiceStatus;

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

export class InvoiceFormQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  receiptId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;
}

export class InvoiceWriteDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiProperty({ maxLength: PURCHASE_INVOICE_NUMBER_MAX })
  @Transform(trimmed)
  @IsString()
  @MaxLength(PURCHASE_INVOICE_NUMBER_MAX)
  invoiceNumber!: string;

  @ApiPropertyOptional({ maxLength: PURCHASE_INVOICE_AUTHORIZATION_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(PURCHASE_INVOICE_AUTHORIZATION_MAX)
  authorizationCode?: string | null;

  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  date!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  purchaseOrderId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  goodsReceiptId?: string | null;

  @ApiProperty({ enum: ['BOB', 'USD'] })
  @IsIn(['BOB', 'USD'])
  currency!: Currency;

  @ApiProperty({ description: 'Decimal string with up to two decimals' })
  @Transform(trimmed)
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'total must be a decimal amount with up to two decimals' })
  total!: string;

  @ApiProperty()
  @IsBoolean()
  withVatCredit!: boolean;

  @ApiPropertyOptional({ enum: PURCHASE_DOCUMENT_KINDS, description: 'NO_INVOICE: a receipt without VAT credit whose payments withhold IUE and IT' })
  @IsOptional()
  @IsIn([...PURCHASE_DOCUMENT_KINDS])
  documentKind?: PurchaseDocumentKind;

  @ApiPropertyOptional({ enum: WITHHOLDING_KINDS })
  @IsOptional()
  @IsIn([...WITHHOLDING_KINDS])
  withholdingKind?: WithholdingKind;

  @ApiPropertyOptional({ maxLength: PURCHASE_INVOICE_NOTES_MAX })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(PURCHASE_INVOICE_NOTES_MAX)
  notes?: string | null;

  @ApiProperty({ description: 'true saves a draft; false registers the invoice' })
  @IsBoolean()
  draft!: boolean;

  @ApiPropertyOptional({ description: 'The `updatedAt` the editor read (required to edit a draft)' })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;
}

export class InvoiceCommandDto {
  @ApiProperty({ description: 'The `updatedAt` the screen read' })
  @IsISO8601()
  expectedUpdatedAt!: string;
}

export class VerifyInvoiceNitDto {
  @ApiPropertyOptional({ description: 'The corrected NIT of the supplier; the NIT it has when left out' })
  @IsOptional()
  @Transform(blankToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  nit?: string | null;
}
