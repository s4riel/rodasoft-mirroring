import { Route } from '@angular/router';
import { accountingHomeRedirect, requiresAccountingTab } from './accounting-permission.guard';
import { ACCOUNTING_TABS } from './accounting-tabs';

/** Every tab of the accounting section and the screen it opens. */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent'>> = {
  accounts: { loadComponent: () => import('./accounts/accounts.page').then((m) => m.AccountsPage) },
  'fiscal-years': { loadComponent: () => import('./fiscal-years/fiscal-years.page').then((m) => m.FiscalYearsPage) },
  settings: { loadComponent: () => import('./settings/settings.page').then((m) => m.AccountingSettingsPage) },
};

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
    children: [{ path: '', pathMatch: 'full', redirectTo: accountingHomeRedirect }, ...tabRoutes],
  },
];
