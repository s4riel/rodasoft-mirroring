import { Module } from '@nestjs/common';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { PurchasingModule } from '../purchasing/purchasing.module';
import { StorageService } from '../../common/storage/storage.service';
import { AccountsController } from './accounts/accounts.controller';
import { AccountsImportService } from './accounts/accounts-import.service';
import { AccountsService } from './accounts/accounts.service';
import { FiscalYearsController } from './fiscal-years/fiscal-years.controller';
import { FiscalYearsService } from './fiscal-years/fiscal-years.service';
import { LegalBooksController } from './legal-books/legal-books.controller';
import { LegalBooksService } from './legal-books/legal-books.service';
import { StatementsController } from './statements/statements.controller';
import { StatementsExportService } from './statements/statements-export.service';
import { StatementsService } from './statements/statements.service';
import { AccountBalancesService } from './books/account-balances';
import { BooksController } from './books/books.controller';
import { BooksExportService } from './books/books-export.service';
import { LedgerService } from './books/ledger.service';
import { TrialBalanceService } from './books/trial-balance.service';
import { ClosingsController } from './closings/closings.controller';
import { ClosingsService } from './closings/closings.service';
import { YearCloseController } from './closings/year-close.controller';
import { YearCloseService } from './closings/year-close.service';
import { YearOpeningExportService } from './closings/year-opening-export.service';
import { YearOpeningService } from './closings/year-opening.service';
import { EntriesController } from './entries/entries.controller';
import { EntriesService } from './entries/entries.service';
import { EntryAttachmentsService } from './entries/entry-attachments.service';
import { EntryPostingService } from './entries/entry-posting.service';
import { EntrySourcesService } from './entries/entry-sources.service';
import { JournalExportService } from './entries/journal-export.service';
import { OpeningEntryController } from './opening/opening-entry.controller';
import { OpeningEntryService } from './opening/opening-entry.service';
import { PendingPostingsController } from './pending-postings/pending-postings.controller';
import { PendingPostingsService } from './pending-postings/pending-postings.service';
import { AccountingProvisioningService } from './provisioning/accounting-provisioning.service';
import { CostCentersService } from './setup/cost-centers.service';
import { ExchangeRatesService } from './setup/exchange-rates.service';
import { MappingsService } from './setup/mappings.service';
import { SetupController } from './setup/setup.controller';
import { BankAccountsService } from './banks/bank-accounts.service';
import { BankMovementsService } from './banks/bank-movements.service';
import { BankReconciliationsController } from './banks/bank-reconciliations.controller';
import { BankReconciliationsService } from './banks/bank-reconciliations.service';
import { BankStatementsService } from './banks/bank-statements.service';
import { BanksController } from './banks/banks.controller';
import { AssetCategoriesService } from './fixed-assets/asset-categories.service';
import { DepreciationRunsService } from './fixed-assets/depreciation-runs.service';
import { FixedAssetsController } from './fixed-assets/fixed-assets.controller';
import { FixedAssetsService } from './fixed-assets/fixed-assets.service';
import { AccountingSummaryController } from './summary/accounting-summary.controller';
import { AccountingSummaryService } from './summary/accounting-summary.service';
import { BankingRiskService } from './taxes/banking-risk.service';
import { TaxCalendarService } from './taxes/tax-calendar.service';
import { TaxReturnsService } from './taxes/tax-returns.service';
import { TaxesController } from './taxes/taxes.controller';
import { WithholdingsService } from './taxes/withholdings.service';
import { CollectionsService } from './receivables/collections.service';
import { ReceivablesController } from './receivables/receivables.controller';
import { ReceivablesService } from './receivables/receivables.service';
import { StatementService } from './receivables/statement.service';
import { StoreCreditService } from './receivables/store-credit.service';

import { DashboardModule } from '../dashboard/dashboard.module';
import { ReceivablesDashboardProvider } from './receivables/receivables-dashboard.provider';

/**
 * Accounting foundations (HU-CON-01, 07, 08, 09) and the vouchers (HU-CON-02, 10, 11, 12, 13): the chart of accounts, fiscal years and periods, the setup,
 * the journal book, the general ledger and the trial balance (HU-CON-05, 18), manual vouchers, the "En espera" inbox of automatic entries and the opening entry, and receivables (HU-CON-03, 14, 15). The worker writes the automatic entries.
 */
@Module({
  imports: [InvoicingModule, PurchasingModule, DashboardModule],
  controllers: [AccountingSummaryController, AccountsController, FiscalYearsController, SetupController, EntriesController, PendingPostingsController, OpeningEntryController, BooksController, StatementsController, LegalBooksController, ReceivablesController, ClosingsController, YearCloseController, BanksController, BankReconciliationsController, FixedAssetsController, TaxesController],
  providers: [
    ReceivablesDashboardProvider,
    AccountingSummaryService,
    AccountsService,
    AccountsImportService,
    FiscalYearsService,
    ClosingsService,
    YearCloseService,
    YearOpeningService,
    YearOpeningExportService,
    MappingsService,
    CostCentersService,
    ExchangeRatesService,
    AccountingProvisioningService,
    EntriesService,
    EntryPostingService,
    EntryAttachmentsService,
    EntrySourcesService,
    JournalExportService,
    OpeningEntryService,
    PendingPostingsService,
    LedgerService,
    TrialBalanceService,
    AccountBalancesService,
    StatementsService,
    StatementsExportService,
    LegalBooksService,
    BooksExportService,
    BankAccountsService,
    BankMovementsService,
    BankReconciliationsService,
    BankStatementsService,
    AssetCategoriesService,
    FixedAssetsService,
    DepreciationRunsService,
    TaxCalendarService,
    TaxReturnsService,
    WithholdingsService,
    BankingRiskService,
    CollectionsService,
    ReceivablesService,
    StatementService,
    StoreCreditService,
    StorageService,
  ],
  exports: [AccountingProvisioningService, ExchangeRatesService, ReceivablesService],
})
export class AccountingModule {}
