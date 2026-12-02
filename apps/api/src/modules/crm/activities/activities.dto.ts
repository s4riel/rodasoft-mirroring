import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  ActivityAgendaQuery,
  CompleteActivityInput,
  NextActivityInput,
  OverdueActivityQuery,
  RescheduleActivitiesInput,
  SaveCrmActivityInput,
} from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { blankToNull, ISO_DAY, TIME, trim } from '../crm-validation';

const TYPES = ['CALL', 'VISIT', 'WHATSAPP', 'EMAIL'];
/** `ALL` (with `crm.activities.view-all`) or one seller. */
const OWNER = /^(ALL|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class NextActivityDto implements NextActivityInput {
  @ApiProperty({ example: '2026-12-01' })
  @Matches(ISO_DAY)
  day!: string;

  @ApiProperty({ example: '10:30' })
  @Matches(TIME)
  time!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class SaveCrmActivityDto implements SaveCrmActivityInput {
  @ApiProperty({ enum: TYPES })
  @IsIn(TYPES)
  type!: 'CALL' | 'VISIT' | 'WHATSAPP' | 'EMAIL';

  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  contactId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  opportunityId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'What happened; required to log a done activity' })
  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(1000)
  result?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Schedule it for later instead of logging it as done' })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsISO8601()
  scheduledAt?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @ValidateNested()
  @Type(() => NextActivityDto)
  next?: NextActivityDto | null;
}

export class CompleteActivityDto implements CompleteActivityInput {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  result!: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @ValidateNested()
  @Type(() => NextActivityDto)
  next?: NextActivityDto | null;
}

export class ActivityAgendaQueryDto implements ActivityAgendaQuery {
  @ApiPropertyOptional({ example: '2026-11-24' })
  @IsOptional()
  @Matches(ISO_DAY)
  weekOf?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ enum: TYPES })
  @IsOptional()
  @IsIn(TYPES)
  type?: 'CALL' | 'VISIT' | 'WHATSAPP' | 'EMAIL';

  @ApiPropertyOptional({ enum: ['PENDING', 'DONE', 'OVERDUE'] })
  @IsOptional()
  @IsIn(['PENDING', 'DONE', 'OVERDUE'])
  state?: 'PENDING' | 'DONE' | 'OVERDUE';

  @ApiPropertyOptional({ description: 'A seller, or ALL; only with crm.activities.view-all' })
  @IsOptional()
  @Matches(OWNER)
  ownerId?: string;
}

export class OverdueActivityQueryDto implements OverdueActivityQuery {
  @ApiPropertyOptional({ enum: TYPES })
  @IsOptional()
  @IsIn(TYPES)
  type?: 'CALL' | 'VISIT' | 'WHATSAPP' | 'EMAIL';

  @ApiPropertyOptional({ description: 'Minimum days late' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  minDelayDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(OWNER)
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class OwnerQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(OWNER)
  ownerId?: string;
}

export class RescheduleActivitiesDto implements RescheduleActivitiesInput {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids!: string[];

  @ApiProperty()
  @IsISO8601()
  scheduledAt!: string;
}
