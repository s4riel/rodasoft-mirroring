import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { WebCatalogBulkAction, WebCatalogVisibility } from '@rodasoft/domain';

export const WEB_CATALOG_VISIBILITIES = ['all', 'published', 'hidden', 'featured'] as const satisfies readonly WebCatalogVisibility[];
export const WEB_CATALOG_ACTIONS = ['publish', 'hide', 'feature', 'unfeature'] as const satisfies readonly WebCatalogBulkAction[];
export const WEB_CATALOG_PAGE_SIZE_MAX = 100;
export const WEB_CATALOG_BULK_MAX = 200;

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty text is stored as nothing. */
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : trimmed({ value }));

export class WebCatalogQueryDto {
  @ApiPropertyOptional({ description: 'Matches the code, the SKU or the name' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(80)
  search?: string;

  @ApiPropertyOptional({ enum: WEB_CATALOG_VISIBILITIES })
  @IsOptional()
  @IsIn(WEB_CATALOG_VISIBILITIES)
  visibility?: WebCatalogVisibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: WEB_CATALOG_PAGE_SIZE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(WEB_CATALOG_PAGE_SIZE_MAX)
  pageSize?: number;
}

export class WebCatalogUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @ApiPropertyOptional({ description: 'Lowercase words joined by "-"' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(160)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  slug?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(70)
  seoTitle?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(170)
  seoDescription?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Most units the store shows; null removes the cap' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  storeStockCap?: number | null;
}

export class WebCatalogBulkDto {
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WEB_CATALOG_BULK_MAX)
  @IsUUID('all', { each: true })
  ids!: string[];

  @ApiPropertyOptional({ enum: WEB_CATALOG_ACTIONS })
  @IsIn(WEB_CATALOG_ACTIONS)
  action!: WebCatalogBulkAction;
}
