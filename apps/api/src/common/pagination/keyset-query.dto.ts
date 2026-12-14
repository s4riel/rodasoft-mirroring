import { ApiPropertyOptional } from '@nestjs/swagger';
import { KEYSET_LIMIT_MAX } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * Optional cursor pagination for a list. Without `keyset`/`cursor` the list keeps answering `page`/`total` exactly as
 * before; with them it answers `{ items, nextCursor, limit }` and skips the `count(*)` and the OFFSET.
 */
export class KeysetQueryDto {
  @ApiPropertyOptional({ description: 'Switches the list to cursor pagination (first page); implied by `cursor`' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  keyset?: boolean;

  @ApiPropertyOptional({ description: 'The `nextCursor` of the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: KEYSET_LIMIT_MAX, description: 'Page size in cursor mode' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(KEYSET_LIMIT_MAX)
  limit?: number;
}
