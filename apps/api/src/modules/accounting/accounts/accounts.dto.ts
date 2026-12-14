import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ACCOUNT_NAME_MAX, ACCOUNT_NATURES, ACCOUNT_TYPES, CASH_FLOW_CLASSES,
  STATEMENT_SECTIONS, type AccountListQuery, type SaveAccountInput, type UpdateAccountInput } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { toBoolean, trim } from '../accounting-validation';

export class AccountListQueryDto implements AccountListQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  postable?: boolean;
}

export class SaveAccountDto implements SaveAccountInput {
  @ApiProperty({ example: '1.1.1.01' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  code!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ACCOUNT_NAME_MAX)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ enum: ACCOUNT_TYPES })
  @IsOptional()
  @IsIn(ACCOUNT_TYPES)
  type?: (typeof ACCOUNT_TYPES)[number];

  @ApiPropertyOptional({ enum: ACCOUNT_NATURES })
  @IsOptional()
  @IsIn(ACCOUNT_NATURES)
  nature?: (typeof ACCOUNT_NATURES)[number];

  @ApiPropertyOptional({ enum: ['BOB', 'USD'] })
  @IsOptional()
  @IsIn(['BOB', 'USD'])
  currency?: 'BOB' | 'USD';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresParty?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresCostCenter?: boolean;

  @ApiPropertyOptional({ enum: CASH_FLOW_CLASSES, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(CASH_FLOW_CLASSES)
  cashFlowClass?: (typeof CASH_FLOW_CLASSES)[number] | null;

  @ApiPropertyOptional({ enum: STATEMENT_SECTIONS, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(STATEMENT_SECTIONS)
  statementSection?: (typeof STATEMENT_SECTIONS)[number] | null;
}

export class UpdateAccountDto implements UpdateAccountInput {
  @ApiProperty({ description: 'The updatedAt of the account that was read' })
  @IsDateString()
  expectedUpdatedAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ACCOUNT_NAME_MAX)
  name?: string;

  @ApiPropertyOptional({ enum: ACCOUNT_TYPES })
  @IsOptional()
  @IsIn(ACCOUNT_TYPES)
  type?: (typeof ACCOUNT_TYPES)[number];

  @ApiPropertyOptional({ enum: ACCOUNT_NATURES })
  @IsOptional()
  @IsIn(ACCOUNT_NATURES)
  nature?: (typeof ACCOUNT_NATURES)[number];

  @ApiPropertyOptional({ enum: ['BOB', 'USD'] })
  @IsOptional()
  @IsIn(['BOB', 'USD'])
  currency?: 'BOB' | 'USD';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresParty?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresCostCenter?: boolean;

  @ApiPropertyOptional({ enum: CASH_FLOW_CLASSES, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(CASH_FLOW_CLASSES)
  cashFlowClass?: (typeof CASH_FLOW_CLASSES)[number] | null;

  @ApiPropertyOptional({ enum: STATEMENT_SECTIONS, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(STATEMENT_SECTIONS)
  statementSection?: (typeof STATEMENT_SECTIONS)[number] | null;
}
