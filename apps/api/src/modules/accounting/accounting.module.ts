import { Module } from '@nestjs/common';
import { AccountsController } from './accounts/accounts.controller';
import { AccountsImportService } from './accounts/accounts-import.service';
import { AccountsService } from './accounts/accounts.service';
import { FiscalYearsController } from './fiscal-years/fiscal-years.controller';
import { FiscalYearsService } from './fiscal-years/fiscal-years.service';
import { AccountingProvisioningService } from './provisioning/accounting-provisioning.service';
import { CostCentersService } from './setup/cost-centers.service';
import { ExchangeRatesService } from './setup/exchange-rates.service';
import { MappingsService } from './setup/mappings.service';
import { SetupController } from './setup/setup.controller';

/**
 * Accounting foundations (HU-CON-01, 07, 08, 09): the chart of accounts, fiscal years and periods, and the setup (account mappings, cost centers,
 * exchange rate). Vouchers, the worker consumers and the reports arrive with the next blocks.
 */
@Module({
  controllers: [AccountsController, FiscalYearsController, SetupController],
  providers: [AccountsService, AccountsImportService, FiscalYearsService, MappingsService, CostCentersService, ExchangeRatesService, AccountingProvisioningService],
  exports: [AccountingProvisioningService, ExchangeRatesService],
})
export class AccountingModule {}
