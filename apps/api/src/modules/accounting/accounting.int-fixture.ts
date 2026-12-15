/**
 * Shared setup of the accounting integration specs (HU-CON-01, 07, 08, 09) against the real Postgres. It reuses the two companies and the users of the
 * POS fixture, provisions accounting for the first one and builds the accounting services for one caller at a time.
 */
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { AccountingPeriodGuard } from '../../common/accounting/accounting-period.guard';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { createPosFixture, type Caller } from '../sales/pos/pos.int-fixture';
import { BooksExportService } from './books/books-export.service';
import { AccountBalancesService } from './books/account-balances';
import { LegalBooksService } from './legal-books/legal-books.service';
import { StatementsExportService } from './statements/statements-export.service';
import { StatementsService } from './statements/statements.service';
import { LedgerService } from './books/ledger.service';
import { TrialBalanceService } from './books/trial-balance.service';
import { ClosingsService } from './closings/closings.service';
import { YearCloseService } from './closings/year-close.service';
import { YearOpeningExportService } from './closings/year-opening-export.service';
import { YearOpeningService } from './closings/year-opening.service';
import { EntriesService } from './entries/entries.service';
import { EntryAttachmentsService } from './entries/entry-attachments.service';
import { EntryPostingService } from './entries/entry-posting.service';
import { EntrySourcesService } from './entries/entry-sources.service';
import { JournalExportService } from './entries/journal-export.service';
import { OpeningEntryService } from './opening/opening-entry.service';
import { PendingPostingsService } from './pending-postings/pending-postings.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { StorageService } from '../../common/storage/storage.service';
import { AccountsImportService } from './accounts/accounts-import.service';
import { AccountsService } from './accounts/accounts.service';
import { FiscalYearsService } from './fiscal-years/fiscal-years.service';
import { provisionAccounting } from './provisioning/provision-accounting';
import { CostCentersService } from './setup/cost-centers.service';
import { ExchangeRatesService } from './setup/exchange-rates.service';
import { MappingsService } from './setup/mappings.service';
import { BankAccountsService } from './banks/bank-accounts.service';
import { BankMovementsService } from './banks/bank-movements.service';
import { BankReconciliationsService } from './banks/bank-reconciliations.service';
import { BankStatementsService } from './banks/bank-statements.service';
import { AssetCategoriesService } from './fixed-assets/asset-categories.service';
import { DepreciationRunsService } from './fixed-assets/depreciation-runs.service';
import { FixedAssetsService } from './fixed-assets/fixed-assets.service';
import { BankingRiskService } from './taxes/banking-risk.service';
import { TaxCalendarService } from './taxes/tax-calendar.service';
import { TaxReturnsService } from './taxes/tax-returns.service';
import { WithholdingsService } from './taxes/withholdings.service';
import { CollectionsService } from './receivables/collections.service';
import { ReceivablesService } from './receivables/receivables.service';
import { StatementService } from './receivables/statement.service';
import { StoreCreditService } from './receivables/store-credit.service';

export function createAccountingFixture(prefix: string) {
  const pos = createPosFixture(prefix);
  const { state } = pos;
  const prisma = state.base as unknown as PrismaService;
  const settings = new SettingsService(prisma);
  /** Permissions of the accounting callers (the closings read them for the row actions); none unless granted. */
  const accountingPermissions = new Map<string, string[]>();
  const membership = { permissions: async (id: string) => new Set(accountingPermissions.get(id) ?? []) } as never;
  function grantAccounting(caller: Caller, ...permissions: string[]) {
    accountingPermissions.set(caller.membershipId, permissions);
  }

  /** The accounting services as one caller sees them, in the given company. */
  function accounting(caller: Caller = state.cashier, companyId: string = state.companyId) {
    pos.useCompany(companyId);
    const cls = { get: (k: string) => (k === 'companyId' ? companyId : k === 'membershipId' ? caller.membershipId : k === 'userId' ? caller.userId : null) } as never;
    const audit = new AuditService(prisma, cls);
    const accounts = new AccountsService(prisma, cls, audit, settings);
    const guard = new AccountingPeriodGuard();
    const sources = new EntrySourcesService(prisma);
    const entries = new EntriesService(prisma, cls, audit, sources);
    const posting = new EntryPostingService(prisma, cls, audit, guard, entries);
    const ledger = new LedgerService(prisma, cls, sources);
    const balances = new AccountBalancesService(prisma, cls);
    const trialBalance = new TrialBalanceService(prisma, balances);
    const statements = new StatementsService(prisma, cls, balances, settings);
    const outbox = new OutboxService(prisma, cls);
    const bankMovementsService = new BankMovementsService(prisma, cls, settings, audit, outbox);
    const assetCategories = new AssetCategoriesService(prisma, cls, audit);
    const taxCalendar = new TaxCalendarService(prisma, cls, settings);
    const taxReturns = new TaxReturnsService(prisma, cls, audit, outbox, guard, settings, statements, taxCalendar);
    const yearOpening = new YearOpeningService(prisma, balances);
    return {
      taxCalendar,
      taxReturns,
      withholdings: new WithholdingsService(prisma, cls, audit),
      bankingRisk: new BankingRiskService(prisma, cls, settings, audit),
      closings: new ClosingsService(prisma, cls, audit, guard, outbox, settings, membership),
      yearClose: new YearCloseService(prisma, cls, audit, guard, posting, balances, settings, membership, taxReturns),
      yearOpening,
      yearOpeningExporter: new YearOpeningExportService(prisma, cls, yearOpening, statements, audit),
      bankAccounts: new BankAccountsService(prisma, cls, audit),
      assetCategories,
      fixedAssets: new FixedAssetsService(prisma, cls, audit, outbox, guard, assetCategories),
      depreciationRuns: new DepreciationRunsService(prisma, cls, audit, outbox, guard),
      bankMovements: bankMovementsService,
      bankStatements: new BankStatementsService(prisma, cls, audit),
      bankReconciliations: new BankReconciliationsService(prisma, cls, audit, settings, bankMovementsService),
      collections: new CollectionsService(prisma, cls, settings, audit, outbox),
      receivables: new ReceivablesService(prisma, cls, audit),
      statement: new StatementService(prisma, cls, audit, outbox, settings),
      storeCredit: new StoreCreditService(prisma, cls, audit, outbox),
      ledger,
      trialBalance,
      statements,
      statementsExporter: new StatementsExportService(prisma, cls, statements, audit),
      legalBooks: new LegalBooksService(prisma, cls, audit, settings, balances, statements, trialBalance, yearOpening),
      bookExporter: new BooksExportService(prisma, cls, ledger, trialBalance, audit),
      entries,
      posting,
      attachments: new EntryAttachmentsService(prisma, cls, audit, new StorageService({ get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? pos.storageDir : 'local') } as never)),
      exporter: new JournalExportService(prisma, cls, entries, audit),
      opening: new OpeningEntryService(prisma, cls, audit, entries, posting, new OutboxService(prisma, cls)),
      pending: new PendingPostingsService(prisma, cls, audit, new OutboxService(prisma, cls), sources),
      accounts,
      importer: new AccountsImportService(prisma, cls, audit, settings, accounts),
      years: new FiscalYearsService(prisma, cls, audit, settings),
      mappings: new MappingsService(prisma, cls, audit),
      costCenters: new CostCentersService(prisma, cls, audit),
      rates: new ExchangeRatesService(prisma, cls, audit, settings),
    };
  }

  /** The standard chart, the current year, a cost center per branch and the default mappings. */
  function provision(companyId: string = state.companyId) {
    return provisionAccounting(state.base, companyId);
  }

  /** An account straight in the table, for the tests that need a chart of their own. */
  async function account(code: string, data: { name?: string; parentId?: string | null; level?: number; isPostable?: boolean; type?: 'ASSET' | 'EXPENSE' } = {}, companyId: string = state.companyId) {
    return state.base.account.create({
      data: { companyId, code, name: data.name ?? `Cuenta ${code}`, level: data.level ?? code.split('.').length, parentId: data.parentId ?? null, type: data.type ?? 'ASSET', nature: 'DEBIT', isPostable: data.isPostable ?? true },
    });
  }

  /** A posted entry with one line on the account, so the account "has movements" and the chart is locked. */
  async function postEntry(accountId: string, companyId: string = state.companyId, status: 'POSTED' | 'DRAFT' = 'POSTED') {
    // a posted entry is numbered and belongs to a fiscal year (a database check)
    const year =
      (await state.base.fiscalYear.findFirst({ where: { companyId, year: 2026 } })) ??
      (await state.base.fiscalYear.create({ data: { companyId, year: 2026, startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-12-31T00:00:00Z') } }));
    const number = status === 'POSTED' ? (await state.base.journalEntry.count({ where: { companyId, fiscalYearId: year.id, type: 'ADJUSTMENT' } })) + 1 : null;
    const entry = await state.base.journalEntry.create({
      data: {
        companyId,
        type: 'ADJUSTMENT',
        date: new Date('2026-01-15T00:00:00Z'),
        period: '2026-01',
        gloss: 'Test entry',
        status,
        number,
        fiscalYearId: status === 'POSTED' ? year.id : null,
        postedAt: status === 'POSTED' ? new Date() : null,
      },
    });
    await state.base.journalLine.create({ data: { companyId, entryId: entry.id, lineNo: 1, accountId, debit: '10.00', credit: '0.00' } });
    return entry;
  }

  /** Removes everything accounting wrote for the two companies, so each test starts from nothing. */
  async function clean() {
    const companies = [state.companyId, state.otherCompanyId];
    const where = { companyId: { in: companies } };
    await state.base.withholding.deleteMany({ where });
    await state.base.taxReminder.deleteMany({ where });
    await state.base.taxReturn.deleteMany({ where });
    await state.base.documentSequence.deleteMany({ where: { ...where, key: 'WITHHOLDING' } });
    await state.base.depreciationRunLine.deleteMany({ where });
    await state.base.depreciationRun.deleteMany({ where });
    await state.base.fixedAsset.deleteMany({ where });
    await state.base.assetCategory.deleteMany({ where });
    await state.base.documentSequence.deleteMany({ where: { ...where, key: 'FIXED_ASSET' } });
    await state.base.bankMatch.deleteMany({ where });
    await state.base.bankReconciliation.deleteMany({ where });
    await state.base.bankMovement.updateMany({ where, data: { statementLineId: null, parentMovementId: null } });
    await state.base.bankStatementLine.deleteMany({ where });
    await state.base.bankStatement.deleteMany({ where });
    await state.base.bankMovement.deleteMany({ where });
    await state.base.collectionAllocation.deleteMany({ where });
    await state.base.collectionTender.deleteMany({ where });
    await state.base.collection.deleteMany({ where });
    await state.base.storeCreditRefund.deleteMany({ where });
    await state.base.journalAttachment.deleteMany({ where });
    await state.base.pendingPosting.deleteMany({ where });
    await state.base.outboxEvent.deleteMany({ where: { companyId: { in: companies }, type: 'entry.generate' } });
    await state.base.vatPeriod.deleteMany({ where });
    await state.base.legalBookExport.deleteMany({ where });
    await state.base.journalLine.deleteMany({ where });
    await state.base.journalEntry.updateMany({ where, data: { reversalOfId: null } });
    await state.base.journalEntry.deleteMany({ where });
    await state.base.journalSequence.deleteMany({ where });
    await state.base.accountMapping.deleteMany({ where });
    await state.base.costCenter.deleteMany({ where });
    await state.base.accountingPeriod.deleteMany({ where });
    await state.base.fiscalYear.deleteMany({ where });
    await state.base.exchangeRate.deleteMany({ where });
    for (let level = 5; level >= 1; level--) await state.base.account.deleteMany({ where: { ...where, level } });
    await state.base.paymentAccount.deleteMany({ where });
    await state.base.auditLog.deleteMany({ where });
    await state.base.companySetting.deleteMany({ where: { ...where, key: { startsWith: 'accounting.' } } });
  }

  async function teardown() {
    await clean();
    await pos.teardown();
  }

  async function setSetting(key: string, value: unknown, companyId: string = state.companyId) {
    await state.base.companySetting.upsert({
      where: { companyId_key: { companyId, key } },
      create: { companyId, key, value: value as never },
      update: { value: value as never },
    });
  }

  async function newPaymentAccount(currency: 'BOB' | 'USD' = 'BOB', companyId: string = state.companyId) {
    return state.base.paymentAccount.create({ data: { companyId, name: `Cuenta ${randomUUID().slice(0, 4)}`, bankName: 'Banco Unión', accountNumber: randomUUID().slice(0, 10), currency } });
  }

  return { ...pos, state, prisma, accounting, provision, account, postEntry, grantAccounting, clean, teardown, setSetting, newPaymentAccount };
}
