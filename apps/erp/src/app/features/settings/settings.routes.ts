import { Route } from '@angular/router';
import { unsavedChangesGuard } from '../../core/unsaved-changes.guard';
import { requiresSettingsTab, settingsHomeRedirect } from './settings-permission.guard';
import { SETTINGS_TABS } from './settings-tabs';

/** Every tab of the Settings section and the screen it opens. */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent'>> = {
  overview: { loadComponent: () => import('./overview/overview.page').then((m) => m.OverviewPage) },
  company: { loadComponent: () => import('./company/company.page').then((m) => m.CompanyPage) },
  branches: { loadComponent: () => import('./branches/branches.page').then((m) => m.BranchesPage) },
  users: { loadComponent: () => import('./users/users.page').then((m) => m.UsersPage) },
  roles: { loadComponent: () => import('./roles/roles.page').then((m) => m.RolesPage) },
  taxes: { loadComponent: () => import('./taxes/taxes.page').then((m) => m.TaxesPage) },
  numbering: { loadComponent: () => import('./numbering/numbering.page').then((m) => m.NumberingPage) },
  integrations: { loadComponent: () => import('./integrations/integrations.page').then((m) => m.IntegrationsPage) },
  data: { loadComponent: () => import('./data/data.page').then((m) => m.DataPage) },
  parameters: { loadComponent: () => import('./parameters/parameters.page').then((m) => m.ParametersPage) },
};

/** The tab route is guarded with the tab's permissions, so a screen the user cannot use is not reachable by typing its URL either. */
const tabRoutes: Route[] = SETTINGS_TABS.map((tab) => ({
  path: tab.path,
  title: `${tab.label} · Configuración · ERP`,
  canActivate: [requiresSettingsTab(tab)],
  canDeactivate: tab.key === 'parameters' ? [unsavedChangesGuard] : [],
  data: { title: tab.label },
  ...BUILT_TABS[tab.key],
}));

export const SETTINGS_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./settings-layout.page').then((m) => m.SettingsLayoutPage),
    children: [{ path: '', pathMatch: 'full', redirectTo: settingsHomeRedirect }, ...tabRoutes],
  },
];
