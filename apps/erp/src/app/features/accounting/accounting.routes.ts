import { Route } from '@angular/router';
import { accountingHomeRedirect, requiresAccountingTab } from './accounting-permission.guard';
import { ACCOUNTING_TABS } from './accounting-tabs';

/** Every tab of the accounting section and the screen it opens. */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent'>> = {
  accounts: { loadComponent: () => import('./accounts/accounts.page').then((m) => m.AccountsPage) },
  'fiscal-years': { loadComponent: () => import('./fiscal-years/fiscal-years.page').then((m) => m.FiscalYearsPage) },
  settings: { loadComponent: () => import('./settings/settings.page').then((m) => m.AccountingSettingsPage) },
  entries: { loadComponent: () => import('./vouchers/journal.page').then((m) => m.JournalPage) },
  pending: { loadComponent: () => import('./vouchers/pending.page').then((m) => m.PendingPage) },
  ledger: { loadComponent: () => import('./books/ledger.page').then((m) => m.LedgerPage) },
  'trial-balance': { loadComponent: () => import('./books/trial-balance.page').then((m) => m.TrialBalancePage) },
  opening: { loadComponent: () => import('./vouchers/opening.page').then((m) => m.OpeningPage) },
};

const ENTRIES_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'entries') as (typeof ACCOUNTING_TABS)[number];

/** Writing a voucher needs the permission to create one, not only to view the book. */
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
    ],
  },
];
