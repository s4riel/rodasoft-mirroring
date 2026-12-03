import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiProperty, ApiTags } from '@nestjs/swagger';
import { REVERSAL_REASON_MAX, type DismissPendingInput, type PendingPostingListResponse } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe, pendingPostingIdPipe, trim } from '../accounting-validation';
import { PendingPostingsService, type PendingStatusFilter } from './pending-postings.service';

class PendingListQueryDto {
  @ApiPropertyOptional({ enum: ['WAITING', 'RESOLVED', 'DISMISSED', 'ALL'], default: 'WAITING' })
  @IsOptional()
  @IsIn(['WAITING', 'RESOLVED', 'DISMISSED', 'ALL'])
  status?: PendingStatusFilter;
}

class DismissPendingDto implements DismissPendingInput {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(REVERSAL_REASON_MAX)
  reason!: string;
}

/** HU-CON-02 · "En espera": the events that could not become an entry yet. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/pending-postings')
export class PendingPostingsController {
  constructor(private readonly pending: PendingPostingsService) {}

  @Get()
  @RequirePermissions('accounting.entries.view')
  list(@Query(accountingFilterPipe) query: PendingListQueryDto): Promise<PendingPostingListResponse> {
    return this.pending.list(query.status);
  }

  @Post(':id/retry')
  @HttpCode(202)
  @RequirePermissions('accounting.entries.post')
  retry(@Param('id', pendingPostingIdPipe) id: string): Promise<{ queued: true }> {
    return this.pending.retry(id);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  @RequirePermissions('accounting.entries.post')
  async dismiss(@Param('id', pendingPostingIdPipe) id: string, @Body(accountingBodyPipe) body: DismissPendingDto): Promise<{ dismissed: true }> {
    await this.pending.dismiss(id, body.reason);
    return { dismissed: true };
  }
}
