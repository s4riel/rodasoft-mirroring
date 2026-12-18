import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { DashboardHome, DashboardTasks } from '@rodasoft/domain';
import { reportFilterPipe } from '../reports/common/report-controller';
import { DashboardQueryDto } from './dashboard.dto';
import { DashboardService } from './dashboard.service';

/**
 * The Home and the alerts of the topbar. Any signed-in user may ask: there is no permission of its own, each provider checks the permission of the
 * screen its figure comes from and answers nothing when the user cannot open it.
 */
@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('home')
  home(@Query(reportFilterPipe) query: DashboardQueryDto): Promise<DashboardHome> {
    return this.dashboard.home(query.branchId);
  }

  @Get('tasks')
  tasks(@Query(reportFilterPipe) query: DashboardQueryDto): Promise<DashboardTasks> {
    return this.dashboard.tasks(query.branchId);
  }
}
