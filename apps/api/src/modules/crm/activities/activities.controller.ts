import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActivityAgenda, ActivityItem, ActivitySummary, Page, PendingCount } from '@rodasoft/domain';
import { IsOptional, IsUUID } from 'class-validator';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { activityIdPipe, crmBodyPipe, crmFilterPipe } from '../crm-validation';
import { ActivityAgendaQueryDto, CompleteActivityDto, OverdueActivityQueryDto, OwnerQueryDto, RescheduleActivitiesDto, SaveCrmActivityDto } from './activities.dto';
import { ActivitiesService } from './activities.service';

class ActivityHistoryQueryDto {
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  opportunityId?: string;
}

/** HU-CRM-03, 10 · Follow-up activities: log, schedule, complete, the week agenda and the overdue list. */
@ApiTags('crm')
@ApiBearerAuth()
@Controller('crm/activities')
@RequirePermissions('crm.activities.manage')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get()
  agenda(@Query(crmFilterPipe) query: ActivityAgendaQueryDto): Promise<ActivityAgenda> {
    return this.activities.agenda(query);
  }

  @Get('summary')
  summary(@Query(crmFilterPipe) query: OwnerQueryDto): Promise<ActivitySummary> {
    return this.activities.summary(query.ownerId);
  }

  @Get('overdue')
  overdue(@Query(crmFilterPipe) query: OverdueActivityQueryDto): Promise<Page<ActivityItem>> {
    return this.activities.overdue(query);
  }

  @Get('pending-count')
  pendingCount(): Promise<PendingCount> {
    return this.activities.pendingCount();
  }

  @Get('history')
  history(@Query(crmFilterPipe) query: ActivityHistoryQueryDto): Promise<ActivityItem[]> {
    return this.activities.history(query);
  }

  @Post()
  create(@Body(crmBodyPipe) body: SaveCrmActivityDto): Promise<ActivityItem> {
    return this.activities.create(body);
  }

  @Post('reschedule')
  @HttpCode(200)
  reschedule(@Body(crmBodyPipe) body: RescheduleActivitiesDto): Promise<{ rescheduled: number }> {
    return this.activities.reschedule(body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@Param('id', activityIdPipe) id: string, @Body(crmBodyPipe) body: CompleteActivityDto): Promise<ActivityItem> {
    return this.activities.complete(id, body);
  }
}
