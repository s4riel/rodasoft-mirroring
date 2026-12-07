import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PARTY_TYPES, TRIAL_BALANCE_MAX_LEVEL, type LedgerQuery, type TrialBalanceQuery } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { toBoolean } from '../accounting-validation';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-\d{2}$/;

export class LedgerQueryDto implements LedgerQuery {
  @ApiProperty()
  @IsUUID()
  accountId!: string;

  @ApiProperty({ example: '2026-01-01' })
  @Matches(DAY)
  from!: string;

  @ApiProperty({ example: '2026-12-31' })
  @Matches(DAY)
  to!: string;

  @ApiPropertyOptional({ enum: PARTY_TYPES })
  @IsOptional()
  @IsIn(PARTY_TYPES)
  partyType?: (typeof PARTY_TYPES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  costCenterId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class LedgerExportQueryDto extends LedgerQueryDto {
  /** `xlsx` or `pdf`; checked by the service so that a bad one answers `FORMAT_INVALID`. */
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsString()
  format!: string;
}

export class TrialBalanceQueryDto implements TrialBalanceQuery {
  @ApiPropertyOptional({ example: '2026-01' })
  @IsOptional()
  @Matches(PERIOD)
  fromPeriod?: string;

  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @Matches(PERIOD)
  toPeriod?: string;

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
  withoutMovement?: boolean;
}

export class TrialBalanceExportQueryDto extends TrialBalanceQueryDto {
  @ApiProperty({ enum: ['xlsx', 'pdf'] })
  @IsString()
  format!: string;
}
