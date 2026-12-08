import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { OverviewResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { OverviewService } from './overview.service';

/** "Resumen" · readiness checklist of the company. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/overview')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @RequirePermissions('settings.company.view')
  get(): Promise<OverviewResponse> {
    return this.overview.get();
  }
}
