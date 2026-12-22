import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { STORE_MAX_PAGE_SIZE, STORE_SORTS, type StoreSort } from '@rodasoft/domain';

/** `a,b,c` of slugs. Slugs are lowercase ASCII words joined by `-`. */
const SLUG_LIST = /^[a-z0-9-]+(,[a-z0-9-]+)*$/;

const toBoolean = ({ value }: { value: unknown }) => (value === 'true' || value === '1' || value === true ? true : value === 'false' || value === '0' || value === false ? false : value);

/** Query of `GET /store/products`: anonymous input, so every field is bounded. */
export class StoreProductsQueryDto {
  @ApiPropertyOptional({ description: 'Category slug; includes its sub-categories' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(/^[a-z0-9-]+$/)
  category?: string;

  @ApiPropertyOptional({ description: 'Brand slugs, comma separated' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Matches(SLUG_LIST)
  brand?: string;

  @ApiPropertyOptional({ description: 'Sector slugs, comma separated' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(SLUG_LIST)
  sector?: string;

  @ApiPropertyOptional({ description: 'Inner diameter d in mm' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100000)
  d?: number;

  @ApiPropertyOptional({ description: 'Outer diameter D in mm' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100000)
  D?: number;

  @ApiPropertyOptional({ description: 'Width B in mm' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100000)
  B?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  inStock?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  priceMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  priceMax?: number;

  @ApiPropertyOptional({ enum: STORE_SORTS })
  @IsOptional()
  @IsIn(STORE_SORTS)
  sort?: StoreSort;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: STORE_MAX_PAGE_SIZE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(STORE_MAX_PAGE_SIZE)
  pageSize?: number;
}
