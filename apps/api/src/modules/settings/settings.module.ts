import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { AccountingModule } from '../accounting/accounting.module';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { BackupStorage } from './backups/backup-storage';
import { BackupsController } from './backups/backups.controller';
import { BackupsService } from './backups/backups.service';
import { BranchesController } from './branches/branches.controller';
import { BranchesService } from './branches/branches.service';
import { CompanyController } from './company/company.controller';
import { CompanyService } from './company/company.service';
import { IntegrationsController } from './integrations/integrations.controller';
import { IntegrationsService } from './integrations/integrations.service';
import { NumberingController } from './numbering/numbering.controller';
import { NumberingService } from './numbering/numbering.service';
import { OverviewController } from './overview/overview.controller';
import { OverviewService } from './overview/overview.service';
import { ParametersController } from './parameters/parameters.controller';
import { ParametersService } from './parameters/parameters.service';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';
import { TaxesController } from './taxes/taxes.controller';
import { InvitationsController } from './users/invitations.controller';
import { InvitationsService } from './users/invitations.service';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';

/**
 * Settings ("Configuración"): company and branches (HU-CFG-01), users and roles (HU-CFG-02), taxes and currencies (HU-CFG-03), numbering
 * (HU-CFG-04), integrations (HU-CFG-05: SIAT status, e-mail), backups (HU-CFG-07), the company parameters editor and the readiness overview. Taxes reuse the exchange rate of Accounting.
 */
@Module({
  imports: [AccountingModule, InvoicingModule],
  controllers: [CompanyController, BranchesController, UsersController, InvitationsController, RolesController, TaxesController, NumberingController, ParametersController, OverviewController, IntegrationsController, BackupsController],
  providers: [CompanyService, BranchesService, UsersService, InvitationsService, RolesService, NumberingService, ParametersService, OverviewService, IntegrationsService, StorageService, BackupsService, BackupStorage],
})
export class SettingsModule {}
