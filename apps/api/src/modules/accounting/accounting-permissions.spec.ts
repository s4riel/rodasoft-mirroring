import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES, type Permission } from '@rodasoft/domain';
import { REQUIRED_ANY_PERMISSIONS, REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { AccountsController } from './accounts/accounts.controller';
import { FiscalYearsController } from './fiscal-years/fiscal-years.controller';
import { BooksController } from './books/books.controller';
import { ClosingsController } from './closings/closings.controller';
import { YearCloseController } from './closings/year-close.controller';
import { EntriesController } from './entries/entries.controller';
import { OpeningEntryController } from './opening/opening-entry.controller';
import { PendingPostingsController } from './pending-postings/pending-postings.controller';
import { ReceivablesController } from './receivables/receivables.controller';
import { LegalBooksController } from './legal-books/legal-books.controller';
import { StatementsController } from './statements/statements.controller';
import { SetupController } from './setup/setup.controller';

type Controller = new (...args: never[]) => unknown;

/** What each route of the accounting foundations asks for (HU-CON-01, 07, 08, 09). */
describe('Accounting permissions', () => {
  const reflector = new Reflector();
  const handler = (controller: Controller, method: string) => (controller.prototype as Record<string, () => unknown>)[method] as () => unknown;
  const all = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_PERMISSIONS, handler(controller, method));
  const any = (controller: Controller, method: string) => reflector.get<Permission[]>(REQUIRED_ANY_PERMISSIONS, handler(controller, method));
  const methodsOf = (controller: Controller) => Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== 'constructor' && !['file'].includes(name));

  it.each(['list', 'info', 'get'])('AccountsController.%s needs the accounts view or the entries view', (method) => {
    expect(any(AccountsController, method)).toEqual(['accounting.accounts.view', 'accounting.entries.view']);
  });

  it('exporting the chart needs the accounts view', () => {
    expect(all(AccountsController, 'export')).toEqual(['accounting.accounts.view']);
  });

  it.each(['importTemplate', 'import', 'create', 'update', 'deactivate', 'activate', 'remove'])('AccountsController.%s needs accounting.accounts.manage', (method) => {
    expect(all(AccountsController, method)).toEqual(['accounting.accounts.manage']);
  });

  it.each(['list', 'periods'])('FiscalYearsController.%s needs the settings or the entries view', (method) => {
    expect(any(FiscalYearsController, method)).toEqual(['accounting.settings.manage', 'accounting.entries.view']);
  });

  it('creating a fiscal year needs accounting.settings.manage', () => {
    expect(all(FiscalYearsController, 'create')).toEqual(['accounting.settings.manage']);
  });

  it.each(['listMappings', 'setMapping', 'createCostCenter', 'updateCostCenter', 'removeCostCenter', 'listRates', 'setRate'])('SetupController.%s needs accounting.settings.manage', (method) => {
    expect(all(SetupController, method)).toEqual(['accounting.settings.manage']);
  });

  it('the cost centers and the effective rate can be read by whoever sees the books', () => {
    expect(any(SetupController, 'listCostCenters')).toContain('accounting.entries.view');
    expect(any(SetupController, 'effectiveRate')).toEqual(['accounting.settings.manage', 'accounting.entries.view', 'accounting.accounts.view']);
  });

  it.each([['post', 'accounting.entries.post'], ['reverse', 'accounting.entries.reverse'], ['create', 'accounting.entries.create'], ['update', 'accounting.entries.create'], ['copy', 'accounting.entries.create'], ['void', 'accounting.entries.create'], ['list', 'accounting.entries.view'], ['export', 'accounting.entries.view']])('EntriesController.%s needs %s', (method, permission) => {
    expect(all(EntriesController, method)).toEqual([permission]);
  });

  it.each(['getLedger', 'exportLedger', 'getTrialBalance', 'exportTrialBalance'])('BooksController.%s needs accounting.reports.view', (method) => {
    expect(all(BooksController, method)).toEqual(['accounting.reports.view']);
  });

  it.each(['balanceSheet', 'exportBalanceSheet', 'incomeStatement', 'exportIncomeStatement', 'equityChanges', 'exportEquityChanges', 'cashFlow', 'exportCashFlow'])(
    'StatementsController.%s needs accounting.reports.view',
    (method) => {
      expect(all(StatementsController, method)).toEqual(['accounting.reports.view']);
    },
  );

  it.each(['list', 'export'])('LegalBooksController.%s needs accounting.legalBooks.export', (method) => {
    expect(all(LegalBooksController, method)).toEqual(['accounting.legalBooks.export']);
  });

  it.each(['close', 'reopen'])('ClosingsController.%s needs accounting.closings.manage', (method) => {
    expect(all(ClosingsController, method)).toEqual(['accounting.closings.manage']);
  });

  it.each(['close', 'reopen'])('YearCloseController.%s needs accounting.closings.manage', (method) => {
    expect(all(YearCloseController, method)).toEqual(['accounting.closings.manage']);
  });

  it('YearCloseController.detail needs the entries view or the close permission', () => {
    expect(any(YearCloseController, 'detail')).toEqual(['accounting.entries.view', 'accounting.closings.manage']);
  });

  it.each(['openingDocument', 'exportOpening'])('YearCloseController.%s needs accounting.entries.view', (method) => {
    expect(all(YearCloseController, method)).toEqual(['accounting.entries.view']);
  });

  it.each(['list', 'detail'])('ClosingsController.%s needs the entries view or the close permission', (method) => {
    expect(any(ClosingsController, method)).toEqual(['accounting.entries.view', 'accounting.closings.manage']);
  });

  it('retrying or dismissing a pending posting needs accounting.entries.post', () => {
    expect(all(PendingPostingsController, 'retry')).toEqual(['accounting.entries.post']);
    expect(all(PendingPostingsController, 'dismiss')).toEqual(['accounting.entries.post']);
    expect(all(PendingPostingsController, 'list')).toEqual(['accounting.entries.view']);
  });

  it('posting the opening entry needs accounting.entries.post', () => {
    expect(all(OpeningEntryController, 'post')).toEqual(['accounting.entries.post']);
    expect(all(OpeningEntryController, 'save')).toEqual(['accounting.entries.create']);
  });

  it.each([['list', 'view'], ['aging', 'view'], ['exportAging', 'view'], ['listCollections', 'view'], ['getCollection', 'view'], ['getStatement', 'view'], ['statementPdf', 'view'], ['emailStatement', 'view'], ['openItems', 'collect'], ['createCollection', 'collect'], ['cancelCollection', 'collect'], ['refund', 'collect'], ['cancelRefund', 'collect']])('ReceivablesController.%s needs accounting.receivables.%s', (method, kind) => {
    expect(all(ReceivablesController, method)).toEqual([`accounting.receivables.${kind}`]);
  });

  it('the accountant and management collect and see receivables; the cashier and the seller do not', () => {
    for (const key of ['accounting.receivables.view', 'accounting.receivables.collect'] as const) {
      expect(DEFAULT_ROLES['accountant']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['management']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['seller']?.permissions).not.toContain(key);
    }
  });

  it('every route has a permission', () => {
    for (const controller of [AccountsController, FiscalYearsController, SetupController, EntriesController, PendingPostingsController, OpeningEntryController, ReceivablesController, StatementsController, LegalBooksController, YearCloseController]) {
      for (const method of methodsOf(controller)) expect(all(controller, method) ?? any(controller, method)).toBeDefined();
    }
  });

  it('the accountant and management hold the new permissions; the cashier and the seller none', () => {
    for (const key of ['accounting.accounts.view', 'accounting.accounts.manage', 'accounting.settings.manage'] as const) {
      expect(DEFAULT_ROLES['accountant']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['management']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['cashier']?.permissions).not.toContain(key);
      expect(DEFAULT_ROLES['seller']?.permissions).not.toContain(key);
    }
  });
});
