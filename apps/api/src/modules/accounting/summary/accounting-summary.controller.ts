import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AccountingSummary } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { AccountingSummaryService } from './accounting-summary.service';

/** The "Resumen" tab of Contabilidad (HU-CON-35, CN-01). */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/summary')
export class AccountingSummaryController {
  constructor(private readonly summary: AccountingSummaryService) {}

  @Get()
  @RequirePermissions('accounting.reports.view')
  get(): Promise<AccountingSummary> {
    return this.summary.summary();
  }
}
