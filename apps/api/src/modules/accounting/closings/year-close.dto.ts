import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { YearCloseRequest, YearReopenRequest } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { trim } from '../accounting-validation';

export class YearCloseDto implements YearCloseRequest {
  @ApiProperty()
  @IsString()
  expectedUpdatedAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  confirmInflationAdjustment?: boolean;
}

export class YearReopenDto implements YearReopenRequest {
  /** Judged in the service so a missing or short reason answers with its own code. */
  @ApiProperty()
  @Transform(trim)
  @IsOptional()
  @IsString()
  reason!: string;

  @ApiProperty()
  @IsString()
  expectedUpdatedAt!: string;
}

export class YearOpeningExportQueryDto {
  @ApiProperty({ enum: ['pdf', 'xlsx'] })
  @IsIn(['pdf', 'xlsx'])
  format!: string;
}
