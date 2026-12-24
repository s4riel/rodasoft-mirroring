import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  WEB_NOTES_MAX,
  WEB_ORDER_MAX_LINES,
  WEB_ORDER_MAX_QUANTITY,
  type WebFulfillmentType,
  type WebPaymentMethod,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const PHONE = /^\+?[0-9][0-9 -]{6,19}$/;

export class CartLineDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty({ minimum: 1, maximum: WEB_ORDER_MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(WEB_ORDER_MAX_QUANTITY)
  quantity!: number;
}

export class CheckoutQuoteDto {
  @ApiProperty({ type: [CartLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WEB_ORDER_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CartLineDto)
  items!: CartLineDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pickupBranchId?: string;
}

export class FulfillmentDto {
  @ApiProperty({ enum: ['PICKUP', 'DELIVERY'] })
  @IsIn(['PICKUP', 'DELIVERY'])
  type!: WebFulfillmentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  zoneId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(200)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(200)
  reference?: string;
}

export class ContactDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @Transform(trimmed)
  @Matches(PHONE)
  phone!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsEmail()
  @MaxLength(120)
  email?: string;
}

export class BillingDto {
  @ApiProperty({ description: 'SIN identity document type: 1 CI, 2 CEX, 3 passport, 4 other, 5 NIT' })
  @IsInt()
  @Min(1)
  @Max(5)
  documentType!: number;

  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @MaxLength(20)
  documentNumber!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(2)
  complement?: string;

  @ApiProperty({ description: 'Business name printed on the invoice' })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;
}

/** There is no price field on purpose: the whitelist refuses any the client adds. */
export class CreateStoreOrderDto extends CheckoutQuoteDto {
  @ApiProperty({ type: FulfillmentDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => FulfillmentDto)
  fulfillment!: FulfillmentDto;

  @ApiProperty({ type: ContactDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ContactDto)
  contact!: ContactDto;

  @ApiProperty({ type: BillingDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => BillingDto)
  billing!: BillingDto;

  @ApiProperty({ enum: ['QR', 'TRANSFER'] })
  @IsIn(['QR', 'TRANSFER'])
  paymentMethod!: WebPaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(WEB_NOTES_MAX)
  notes?: string;

  @ApiPropertyOptional({ description: 'The total the buyer saw; a different server total is refused' })
  @IsOptional()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  expectedTotal?: string;
}
