import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class DashboardQueryDto {
  @ApiPropertyOptional({ description: 'The active branch of the selector; without it, every branch the user may operate' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
