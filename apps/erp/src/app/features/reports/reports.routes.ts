import { Route } from '@angular/router';
import { reportsHomeRedirect, requiresReportsArea } from './reports-permission.guard';
import { REPORTS_AREAS } from './reports-tabs';

/** The screen each area opens. Until its block lands every area shows "Disponible próximamente"; each block swaps in its own page here. */
const BUILT_AREAS: Record<string, Pick<Route, 'loadComponent'>> = {};

const comingSoon: Pick<Route, 'loadComponent'> = { loadComponent: () => import('./coming-soon.page').then((m) => m.ComingSoonPage) };

const areaRoutes: Route[] = REPORTS_AREAS.map((area) => ({
  path: area.path,
  title: `${area.label} · Reportes · ERP`,
  canActivate: [requiresReportsArea(area)],
  data: { title: area.label },
  ...(BUILT_AREAS[area.key] ?? comingSoon),
}));

export const REPORTS_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./reports-layout.page').then((m) => m.ReportsLayoutPage),
    children: [{ path: '', pathMatch: 'full', redirectTo: reportsHomeRedirect }, ...areaRoutes],
  },
];
