import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { LEGAL_BOOK_MAX_FOLIO } from '@rodasoft/domain';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class LegalBooksQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fiscalYearId?: string;
}

export class LegalBookExportQueryDto extends LegalBooksQueryDto {
  /** Whole number from 1; the service answers `INVALID_FOLIO` for anything lower. */
  @ApiPropertyOptional({ description: 'Folio of the first page; defaults to the one after the last export of the book' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LEGAL_BOOK_MAX_FOLIO)
  firstFolio?: number;
}
