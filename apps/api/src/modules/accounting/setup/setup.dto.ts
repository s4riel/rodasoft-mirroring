import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { SaveCostCenterInput } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { ISO_DAY, trim } from '../accounting-validation';

export class SetMappingDto {
  @ApiProperty({ nullable: true, description: 'The account the role uses, or null to clear it' })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  accountId!: string | null;
}

export class SaveCostCenterDto implements SaveCostCenterInput {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  branchId?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}

export class UpdateCostCenterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  branchId?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}

export class SetExchangeRateDto {
  /** A decimal string: money is never a JSON number. */
  @ApiProperty({ example: '6.9600' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{1,6}([.,]\d{1,6})?$/)
  rate!: string;
}

export class ExchangeRateQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ISO_DAY)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ISO_DAY)
  to?: string;
}

export class EffectiveRateQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ISO_DAY)
  date?: string;
}
