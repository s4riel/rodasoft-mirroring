import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CrmOptions } from '@rodasoft/domain';
import { RequireAnyPermission } from '../../access/require-permissions.decorator';
import { CrmOptionsService } from './crm-options.service';

/** The sectors, sellers and CRM settings the forms and filters need. */
@ApiTags('crm')
@ApiBearerAuth()
@Controller('crm/options')
export class CrmOptionsController {
  constructor(private readonly options: CrmOptionsService) {}

  @Get()
  @RequireAnyPermission('crm.customers.view', 'crm.opportunities.view', 'crm.activities.manage', 'crm.segments.manage')
  get(): Promise<CrmOptions> {
    return this.options.get();
  }
}
