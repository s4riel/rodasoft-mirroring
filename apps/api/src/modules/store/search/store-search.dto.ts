import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { STORE_SEARCH_MAX_LENGTH } from '@rodasoft/domain';

/** Query of `GET /store/search/suggest`: anonymous input, so it is bounded. */
export class StoreSuggestQueryDto {
  @ApiProperty({ description: 'Code, size (25x52x15), name or brand', maxLength: STORE_SEARCH_MAX_LENGTH })
  @IsString()
  @MaxLength(STORE_SEARCH_MAX_LENGTH)
  q!: string;
}

/** Query of `GET /store/search`. */
export class StoreSearchQueryDto extends StoreSuggestQueryDto {
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}
