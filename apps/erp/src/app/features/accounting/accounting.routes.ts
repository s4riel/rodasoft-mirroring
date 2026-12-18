import { Route } from '@angular/router';
import { accountingHomeRedirect, requiresAccountingTab } from './accounting-permission.guard';
import { ACCOUNTING_TABS, ASSETS_TAB, BANKS_TAB, CLOSINGS_TAB, COLLECT_TAB, RECEIVABLES_TAB, TAXES_TAB } from './accounting-tabs';

/** Every tab of the accounting section and the screen it opens. */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent'>> = {
  summary: { loadComponent: () => import('./summary/summary.page').then((m) => m.AccountingSummaryPage) },
  accounts: { loadComponent: () => import('./accounts/accounts.page').then((m) => m.AccountsPage) },
  'fiscal-years': { loadComponent: () => import('./fiscal-years/fiscal-years.page').then((m) => m.FiscalYearsPage) },
  settings: { loadComponent: () => import('./settings/settings.page').then((m) => m.AccountingSettingsPage) },
  entries: { loadComponent: () => import('./vouchers/journal.page').then((m) => m.JournalPage) },
  pending: { loadComponent: () => import('./vouchers/pending.page').then((m) => m.PendingPage) },
  ledger: { loadComponent: () => import('./books/ledger.page').then((m) => m.LedgerPage) },
  'trial-balance': { loadComponent: () => import('./books/trial-balance.page').then((m) => m.TrialBalancePage) },
  statements: { loadComponent: () => import('./statements/statements.page').then((m) => m.StatementsPage) },
  'legal-books': { loadComponent: () => import('./legal-books/legal-books.page').then((m) => m.LegalBooksPage) },
  opening: { loadComponent: () => import('./vouchers/opening.page').then((m) => m.OpeningPage) },
  closings: { loadComponent: () => import('./closings/closings.page').then((m) => m.ClosingsPage) },
  receivables: { loadComponent: () => import('./receivables/receivables.page').then((m) => m.ReceivablesPage) },
  banks: { loadComponent: () => import('./banks/banks.page').then((m) => m.BanksPage) },
  assets: { loadComponent: () => import('./fixed-assets/fixed-assets.page').then((m) => m.FixedAssetsPage) },
  taxes: { loadComponent: () => import('./taxes/taxes.page').then((m) => m.TaxesPage) },
};

const ENTRIES_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'entries') as (typeof ACCOUNTING_TABS)[number];

/** Writing a voucher needs the permission to create one, not only to view the book. */
/** Importing a statement needs the permission to manage banks, not only to view them. */
const BANKS_MANAGE_TAB = { ...BANKS_TAB, permissions: ['accounting.banks.manage'] } as typeof BANKS_TAB;

const EDIT_TAB = { ...ENTRIES_TAB, permissions: ['accounting.entries.create'] } as typeof ENTRIES_TAB;

/** The tab route is guarded with the tab's permissions, so a screen the user cannot use is not reachable by typing its URL either. */
const tabRoutes: Route[] = ACCOUNTING_TABS.map((tab) => ({
  path: tab.path,
  title: `${tab.label} · ERP`,
  canActivate: [requiresAccountingTab(tab)],
  data: { title: tab.label },
  ...BUILT_TABS[tab.key],
}));

export const ACCOUNTING_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./accounting-layout.page').then((m) => m.AccountingLayoutPage),
    children: [
      { path: '', pathMatch: 'full', redirectTo: accountingHomeRedirect },
      ...tabRoutes,
      // the voucher screens that are not tabs: the editor and the detail of one entry
      {
        path: 'entries/new',
        title: 'Nuevo comprobante · ERP',
        canActivate: [requiresAccountingTab(EDIT_TAB)],
        data: { title: 'Nuevo comprobante' },
        loadComponent: () => import('./vouchers/entry-editor.page').then((m) => m.EntryEditorPage),
      },
      {
        path: 'entries/:id/edit',
        title: 'Editar comprobante · ERP',
        canActivate: [requiresAccountingTab(EDIT_TAB)],
        data: { title: 'Editar comprobante' },
        loadComponent: () => import('./vouchers/entry-editor.page').then((m) => m.EntryEditorPage),
      },
      {
        path: 'entries/:id',
        title: 'Comprobante · ERP',
        canActivate: [requiresAccountingTab(ENTRIES_TAB)],
        data: { title: 'Comprobante' },
        loadComponent: () => import('./vouchers/entry-detail.page').then((m) => m.EntryDetailPage),
      },
      // the receivables screens that are not tabs (HU-CON-03, 14, 15)
      {
        path: 'collections',
        title: 'Cobros registrados · ERP',
        canActivate: [requiresAccountingTab(RECEIVABLES_TAB)],
        data: { title: 'Cobros registrados' },
        loadComponent: () => import('./receivables/collections.page').then((m) => m.CollectionsPage),
      },
      {
        path: 'collections/:id',
        title: 'Cobro · ERP',
        canActivate: [requiresAccountingTab(RECEIVABLES_TAB)],
        data: { title: 'Cobro' },
        loadComponent: () => import('./receivables/collection-detail.page').then((m) => m.CollectionDetailPage),
      },
      {
        path: 'aging',
        title: 'Antigüedad de saldos · ERP',
        canActivate: [requiresAccountingTab(RECEIVABLES_TAB)],
        data: { title: 'Antigüedad de saldos' },
        loadComponent: () => import('./receivables/aging.page').then((m) => m.AgingPage),
      },
      {
        path: 'customers/:customerId/collect',
        title: 'Registrar cobro · ERP',
        canActivate: [requiresAccountingTab(COLLECT_TAB)],
        data: { title: 'Registrar cobro' },
        loadComponent: () => import('./receivables/collection-form.page').then((m) => m.CollectionFormPage),
      },
      {
        path: 'customers/:customerId/statement',
        title: 'Estado de cuenta · ERP',
        canActivate: [requiresAccountingTab(RECEIVABLES_TAB)],
        data: { title: 'Estado de cuenta' },
        loadComponent: () => import('./receivables/statement.page').then((m) => m.StatementPage),
      },
      // the year-end close (HU-CON-23): one fiscal year, reached from the "Cierres" tab
      {
        path: 'closings/year/:fiscalYearId',
        title: 'Cierre de gestión · ERP',
        canActivate: [requiresAccountingTab(CLOSINGS_TAB)],
        data: { title: 'Cierre de gestión' },
        loadComponent: () => import('./closings/year-close.page').then((m) => m.YearClosePage),
      },
      // the fixed assets screens that are not the tab (HU-CON-29, 30); "depreciation" goes before ":id" so it is not read as an id
      {
        path: 'assets/depreciation',
        title: 'Depreciación · ERP',
        canActivate: [requiresAccountingTab(ASSETS_TAB)],
        data: { title: 'Depreciación' },
        loadComponent: () => import('./fixed-assets/depreciation.page').then((m) => m.DepreciationPage),
      },
      {
        path: 'assets/:id',
        title: 'Activo fijo · ERP',
        canActivate: [requiresAccountingTab(ASSETS_TAB)],
        data: { title: 'Activo fijo' },
        loadComponent: () => import('./fixed-assets/fixed-asset.page').then((m) => m.FixedAssetPage),
      },
      // one tax return of a period (HU-CON-25, 26)
      {
        path: 'taxes/:form/:period',
        title: 'Declaración · ERP',
        canActivate: [requiresAccountingTab(TAXES_TAB)],
        data: { title: 'Declaración' },
        loadComponent: () => import('./taxes/tax-return.page').then((m) => m.TaxReturnPage),
      },
      // the banks screens that are not tabs (HU-CON-16, 17)
      {
        path: 'banks/:id',
        title: 'Cuenta bancaria · ERP',
        canActivate: [requiresAccountingTab(BANKS_TAB)],
        data: { title: 'Cuenta bancaria' },
        loadComponent: () => import('./banks/bank-account.page').then((m) => m.BankAccountPage),
      },
      {
        path: 'banks/:id/reconciliation/:period',
        title: 'Conciliación bancaria · ERP',
        canActivate: [requiresAccountingTab(BANKS_TAB)],
        data: { title: 'Conciliación bancaria' },
        loadComponent: () => import('./banks/reconciliation.page').then((m) => m.ReconciliationPage),
      },
      {
        path: 'bank-movements',
        title: 'Movimientos bancarios · ERP',
        canActivate: [requiresAccountingTab(BANKS_TAB)],
        data: { title: 'Movimientos bancarios' },
        loadComponent: () => import('./banks/bank-movements.page').then((m) => m.BankMovementsPage),
      },
      {
        path: 'bank-statements',
        title: 'Extractos bancarios · ERP',
        canActivate: [requiresAccountingTab(BANKS_TAB)],
        data: { title: 'Extractos bancarios' },
        loadComponent: () => import('./banks/statements.page').then((m) => m.StatementsPage),
      },
      {
        path: 'bank-statements/import',
        title: 'Importar extracto · ERP',
        canActivate: [requiresAccountingTab(BANKS_MANAGE_TAB)],
        data: { title: 'Importar extracto' },
        loadComponent: () => import('./banks/statement-import.page').then((m) => m.StatementImportPage),
      },
    ],
  },
];
