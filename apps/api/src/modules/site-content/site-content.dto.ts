import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BANNER_PLACEMENTS,
  CONTENT_FILE_PATTERN,
  CONTENT_LIMITS,
  WHATSAPP_PATTERN,
  isSafeLink,
  youtubeId,
  type BannerPlacement,
  type ContactInput,
  type SaveBannerInput,
  type SaveBranchWebInput,
  type SaveNewsInput,
} from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
  ValidateIf,
  type ValidationOptions,
} from 'class-validator';
import { blankToNull, trim } from '../settings/settings-validation';

function satisfies(name: string, check: (value: string) => boolean, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name,
      target: object.constructor,
      propertyName,
      options,
      validator: { validate: (v: unknown) => typeof v === 'string' && check(v) },
    });
}

/** Null or absent is accepted (the field is cleared); anything else is validated. */
const nullable = () => ValidateIf((_, value) => value !== null && value !== undefined);
const optionalBlank = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class BannerQueryDto {
  @ApiProperty({ enum: BANNER_PLACEMENTS }) @IsIn(BANNER_PLACEMENTS) placement!: BannerPlacement;
}

export class ContactDto implements ContactInput {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CONTENT_LIMITS.contactName)
  name!: string;
  @ApiPropertyOptional() @Transform(optionalBlank) @IsOptional() @IsEmail() @MaxLength(160) email?: string;
  @ApiPropertyOptional()
  @Transform(optionalBlank)
  @IsOptional()
  @Matches(/^\+?[\d\s()-]{6,30}$/, { message: 'phone is not a phone number' })
  phone?: string;
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(CONTENT_LIMITS.contactMessageMin)
  @MaxLength(CONTENT_LIMITS.contactMessage)
  message!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
}

export class SaveBannerDto implements SaveBannerInput {
  @ApiProperty({ enum: BANNER_PLACEMENTS }) @IsIn(BANNER_PLACEMENTS) placement!: BannerPlacement;
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(CONTENT_LIMITS.title) title!: string;
  @ApiPropertyOptional({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @IsString()
  @MaxLength(CONTENT_LIMITS.subtitle)
  subtitle?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Matches(CONTENT_FILE_PATTERN) imageFile?:
    string | null;
  @ApiPropertyOptional({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @satisfies('isSafeLink', isSafeLink)
  @MaxLength(500)
  linkUrl?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @IsString()
  @MaxLength(CONTENT_LIMITS.linkLabel)
  linkLabel?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(999) sortOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPublished?: boolean;
  @ApiPropertyOptional({ nullable: true }) @Transform(blankToNull) @nullable() @IsISO8601() startsAt?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @Transform(blankToNull) @nullable() @IsISO8601() endsAt?:
    string | null;
}

export class SaveNewsDto implements SaveNewsInput {
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(CONTENT_LIMITS.title) title!: string;
  @ApiPropertyOptional()
  @Transform(optionalBlank)
  @IsOptional()
  @IsString()
  @MaxLength(CONTENT_LIMITS.title)
  slug?: string;
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CONTENT_LIMITS.summary)
  summary!: string;
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(CONTENT_LIMITS.body) body!: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Matches(CONTENT_FILE_PATTERN) imageFile?:
    string | null;
  @ApiPropertyOptional({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @satisfies('isYouTube', (v) => youtubeId(v) !== null)
  videoUrl?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPublished?: boolean;
}

const COORDINATE = /^-?\d{1,3}(\.\d{1,6})?$/;

export class SaveBranchWebDto implements SaveBranchWebInput {
  @ApiProperty() @IsBoolean() isVisible!: boolean;
  @ApiProperty({ nullable: true }) @Transform(blankToNull) @nullable() @IsString() @MaxLength(240) address!:
    string | null;
  @ApiProperty({ nullable: true }) @Transform(blankToNull) @nullable() @IsString() @MaxLength(40) phone!:
    string | null;
  @ApiProperty({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @Matches(COORDINATE, { message: 'latitude must be a decimal' })
  latitude!: string | null;
  @ApiProperty({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @Matches(COORDINATE, { message: 'longitude must be a decimal' })
  longitude!: string | null;
  @ApiProperty({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @Matches(WHATSAPP_PATTERN, { message: 'whatsapp must be 8 to 15 digits with the country code' })
  whatsapp!: string | null;
  @ApiProperty({ nullable: true })
  @Transform(blankToNull)
  @nullable()
  @IsString()
  @MaxLength(CONTENT_LIMITS.openingHours)
  openingHours!: string | null;
}
