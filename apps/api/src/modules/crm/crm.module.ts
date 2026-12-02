import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { SalesModule } from '../sales/sales.module';
import { ActivitiesController } from './activities/activities.controller';
import { ActivitiesService } from './activities/activities.service';
import { ContactsService } from './contacts/contacts.service';
import { CreditService } from './credit/credit.service';
import { CrmVisibilityService } from './crm-visibility.service';
import { CrmCustomersController } from './customers/crm-customers.controller';
import { CrmCustomersService } from './customers/crm-customers.service';
import { CustomerDocumentsService } from './customers/customer-documents.service';
import { CustomerOverviewService } from './customers/customer-overview.service';
import { CustomersExportService } from './customers/customers-export.service';
import { CustomersImportService } from './customers/customers-import.service';
import { OpportunitiesController } from './opportunities/opportunities.controller';
import { OpportunitiesExportService } from './opportunities/opportunities-export.service';
import { OpportunitiesService } from './opportunities/opportunities.service';
import { SegmentsController } from './segments/segments.controller';
import { SegmentsExportService } from './segments/segments-export.service';
import { SegmentsService } from './segments/segments.service';
import { CrmOptionsController } from './options/crm-options.controller';
import { CrmOptionsService } from './options/crm-options.service';

/**
 * CRM (HU-CRM-01…12). It extends the `Customer` of the sales module (codes, sectors, contacts, files, credit conditions, 360° view, import)
 * and adds the opportunities board, the follow-up activities and the customer segments.
 */
@Module({
  imports: [SalesModule],
  controllers: [CrmOptionsController, CrmCustomersController, OpportunitiesController, ActivitiesController, SegmentsController],
  providers: [
    StorageService,
    CrmVisibilityService,
    CrmOptionsService,
    CrmCustomersService,
    CustomerOverviewService,
    CustomerDocumentsService,
    CustomersExportService,
    CustomersImportService,
    ContactsService,
    CreditService,
    OpportunitiesService,
    OpportunitiesExportService,
    ActivitiesService,
    SegmentsService,
    SegmentsExportService,
  ],
})
export class CrmModule {}
