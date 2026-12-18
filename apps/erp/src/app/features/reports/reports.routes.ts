import { Route } from '@angular/router';
import type { Permission } from '@rodasoft/domain';
import { reportsHomeRedirect, requiresReportsArea } from './reports-permission.guard';
import { FINANCE_REPORTS, FISCAL_REPORTS, INVENTORY_REPORTS, PURCHASING_REPORTS, SALES_REPORTS, type ReportDef } from './report-areas';
import { REPORTS_AREAS } from './reports-tabs';

/** One route per table report, opening on `home` (the first report unless the area has a page of its own before them). */
const reportRoutes = (reports: readonly ReportDef[], home = reports[0].path.split('/')[1]): Route[] => [
  { path: '', pathMatch: 'full', redirectTo: home },
  ...reports.map((report) => ({
    path: report.path.split('/')[1],
    title: `${report.title} · Reportes · ERP`,
    data: { report },
    loadComponent: () => import('./shared/report-table.page').then((m) => m.ReportTablePage),
  })),
];

interface AreaTab {
  label: string;
  path: string;
  /** Drawn only for whoever holds it. */
  permission?: Permission;
}

/** An area made of table reports: the tabs of its reports and, under them, the generic report page. `own` are pages that are not tables. */
const tableArea = (reports: readonly ReportDef[], own: { tab: AreaTab; route: Route }[] = []): Pick<Route, 'loadComponent' | 'children' | 'data'> => ({
  loadComponent: () => import('./report-area.page').then((m) => m.ReportAreaPage),
  data: { tabs: [...own.map((o) => o.tab), ...reports.map((r): AreaTab => ({ label: r.label, path: r.path, ...(r.requires ? { permission: r.requires } : {}) }))] },
  children: [...own.map((o) => o.route), ...reportRoutes(reports, own[0]?.route.path)],
});

const vatBooks = {
  tab: { label: 'Libros de IVA', path: 'fiscal/vat-books' },
  route: { path: 'vat-books', title: 'Libros de IVA · Reportes · ERP', loadComponent: () => import('./fiscal/vat-books-report.page').then((m) => m.VatBooksReportPage) } satisfies Route,
};

/** The screen each area opens. An area that is not here shows "Disponible próximamente" until its block lands. */
const BUILT_AREAS: Record<string, Pick<Route, 'loadComponent' | 'children' | 'data'>> = {
  sales: tableArea(SALES_REPORTS),
  inventory: tableArea(INVENTORY_REPORTS),
  purchasing: tableArea(PURCHASING_REPORTS),
  finance: tableArea(FINANCE_REPORTS),
  fiscal: tableArea(FISCAL_REPORTS, [vatBooks]),
  audit: { loadComponent: () => import('./audit/audit-log.page').then((m) => m.AuditLogPage) },
};

const comingSoon: Pick<Route, 'loadComponent'> = { loadComponent: () => import('./coming-soon.page').then((m) => m.ComingSoonPage) };

const areaRoutes: Route[] = REPORTS_AREAS.map((area) => ({
  path: area.path,
  title: `${area.label} · Reportes · ERP`,
  canActivate: [requiresReportsArea(area)],
  ...(BUILT_AREAS[area.key] ?? comingSoon),
  data: { title: area.label, ...(BUILT_AREAS[area.key]?.data ?? {}) },
}));

export const REPORTS_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./reports-layout.page').then((m) => m.ReportsLayoutPage),
    children: [{ path: '', pathMatch: 'full', redirectTo: reportsHomeRedirect }, ...areaRoutes],
  },
];
