import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ChangeStageInput, OpportunityBoardQuery, SaveOpportunityInput } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { blankToNull, DECIMAL, ISO_DAY, trim } from '../crm-validation';

const OPEN_STAGES = ['PROSPECT', 'QUOTED', 'NEGOTIATION'];
const ALL_STAGES = [...OPEN_STAGES, 'WON', 'LOST'];
const LOST_REASONS = ['PRICE', 'DELIVERY_TIME', 'OTHER_BRAND', 'OTHER'];

export class OpportunityBoardQueryDto implements OpportunityBoardQuery {
  @ApiPropertyOptional({ description: 'Customer name, code or opportunity number' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sectorId?: string;

  @ApiPropertyOptional({ enum: ALL_STAGES })
  @IsOptional()
  @IsIn(ALL_STAGES)
  stage?: 'PROSPECT' | 'QUOTED' | 'NEGOTIATION' | 'WON' | 'LOST';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;
}

export class SaveOpportunityDto implements SaveOpportunityInput {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  quoteId?: string | null;

  @ApiPropertyOptional({ example: '1500.00', description: 'Defaults to the total of the quote' })
  @IsOptional()
  @Transform(trim)
  @Matches(DECIMAL)
  amount?: string;

  @ApiProperty({ example: '2026-12-15' })
  @Matches(ISO_DAY)
  expectedCloseDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({ enum: OPEN_STAGES })
  @IsOptional()
  @IsIn(OPEN_STAGES)
  stage?: 'PROSPECT' | 'QUOTED' | 'NEGOTIATION';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

export class ChangeStageDto implements ChangeStageInput {
  @ApiProperty({ enum: ALL_STAGES })
  @IsIn(ALL_STAGES)
  stage!: 'PROSPECT' | 'QUOTED' | 'NEGOTIATION' | 'WON' | 'LOST';

  @ApiPropertyOptional({ enum: LOST_REASONS })
  @IsOptional()
  @IsIn(LOST_REASONS)
  lostReason?: 'PRICE' | 'DELIVERY_TIME' | 'OTHER_BRAND' | 'OTHER';

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  lostComment?: string | null;

  @ApiProperty({ description: '`updatedAt` of the opportunity as the screen read it' })
  @IsString()
  expectedUpdatedAt!: string;
}

export class ReopenDto {
  @ApiProperty()
  @IsString()
  expectedUpdatedAt!: string;
}
