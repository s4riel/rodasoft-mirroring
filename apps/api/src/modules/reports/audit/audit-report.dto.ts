import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Max, Min } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const AUDIT_PAGE_SIZE_DEFAULT = 50;
export const AUDIT_PAGE_SIZE_MAX = 100;

/** The audit viewer's filters: a range of days plus who, what and which record. */
export class AuditRangeQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @Matches(DAY)
  from!: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @Matches(DAY)
  to!: string;
}

export class AuditLogQueryDto extends AuditRangeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ description: 'Entity name, e.g. Sale' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  entity?: string;

  @ApiPropertyOptional({ description: 'Action key, e.g. sales.sale.cancellation-approve' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  action?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: AUDIT_PAGE_SIZE_DEFAULT, maximum: AUDIT_PAGE_SIZE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(AUDIT_PAGE_SIZE_MAX)
  size?: number;
}
