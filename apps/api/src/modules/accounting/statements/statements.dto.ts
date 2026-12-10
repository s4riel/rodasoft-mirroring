import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TRIAL_BALANCE_MAX_LEVEL, type BalanceSheetQuery, type FiscalYearStatementQuery, type IncomeStatementQuery } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { toBoolean } from '../accounting-validation';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class BalanceSheetQueryDto implements BalanceSheetQuery {
  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY)
  date?: string;

  @ApiPropertyOptional({ default: TRIAL_BALANCE_MAX_LEVEL })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(TRIAL_BALANCE_MAX_LEVEL)
  level?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  compare?: boolean;
}

export class BalanceSheetExportQueryDto extends BalanceSheetQueryDto {
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsString()
  format!: string;
}

export class IncomeStatementQueryDto implements IncomeStatementQuery {
  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY)
  to?: string;

  @ApiPropertyOptional({ description: 'Empty: consolidated' })
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  compare?: boolean;

  @ApiPropertyOptional({ default: TRIAL_BALANCE_MAX_LEVEL })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(TRIAL_BALANCE_MAX_LEVEL)
  level?: number;
}

export class IncomeStatementExportQueryDto extends IncomeStatementQueryDto {
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsString()
  format!: string;
}

export class FiscalYearStatementQueryDto implements FiscalYearStatementQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fiscalYearId?: string;
}

export class FiscalYearStatementExportQueryDto extends FiscalYearStatementQueryDto {
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsString()
  format!: string;
}
