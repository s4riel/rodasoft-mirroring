import type { Permission } from '@rodasoft/domain';
import type { IconName, NavGroup } from '@rodasoft/ui';
import { FINANCE_REPORTS, FISCAL_REPORTS, INVENTORY_REPORTS, PURCHASING_REPORTS, SALES_REPORTS, type ReportDef } from './report-areas';

/** One area of the reports section: its route and who sees it. */
export interface ReportsArea {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/reports`. */
  path: string;
  /** The area is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
  /** Icon beside the area's name in the reports menu. */
  icon: IconName;
}

/** The areas of the section, each guarded by its own permission (`reports.<area>.view`; the audit log keeps `audit.view`). */
export const REPORTS_AREAS: readonly ReportsArea[] = [
  { key: 'sales', label: 'Ventas', path: 'sales', permissions: ['reports.sales.view'], icon: 'cart' },
  { key: 'inventory', label: 'Inventario', path: 'inventory', permissions: ['reports.inventory.view'], icon: 'inventory' },
  { key: 'purchasing', label: 'Compras', path: 'purchasing', permissions: ['reports.purchasing.view'], icon: 'purchases' },
  { key: 'finance', label: 'Finanzas', path: 'finance', permissions: ['reports.finance.view'], icon: 'wallet' },
  { key: 'fiscal', label: 'Fiscal', path: 'fiscal', permissions: ['reports.fiscal.view'], icon: 'invoice' },
  { key: 'audit', label: 'Auditoría', path: 'audit', permissions: ['audit.view'], icon: 'eye' },
];

export const canSeeReportsArea = (area: ReportsArea, can: (permission: string) => boolean): boolean => area.permissions.some(can);

/** One page of the reports menu: `<area>/<report>` under `/reports`, drawn only for whoever holds `permission` when it has one. */
export interface ReportsPage {
  label: string;
  path: string;
  permission?: Permission;
}

const pages = (reports: readonly ReportDef[]): ReportsPage[] =>
  reports.map((r) => ({ label: r.label, path: r.path, ...(r.requires ? { permission: r.requires } : {}) }));

/** The pages of each area, in menu order. The audit log is an area of one page. */
export const REPORTS_PAGES: Readonly<Record<string, readonly ReportsPage[]>> = {
  sales: pages(SALES_REPORTS),
  inventory: pages(INVENTORY_REPORTS),
  purchasing: pages(PURCHASING_REPORTS),
  finance: pages(FINANCE_REPORTS),
  fiscal: [{ label: 'Libros de IVA', path: 'fiscal/vat-books' }, ...pages(FISCAL_REPORTS)],
  audit: [{ label: 'Bitácora de auditoría', path: 'audit' }],
};

/** The icon of each report in the menu: in the narrow rail of the sidebar only the icons show, so each report gets its own. */
const PAGE_ICONS: Readonly<Record<string, IconName>> = {
  'sales/summary': 'reports',
  'sales/payment-methods': 'card',
  'sales/branch-month': 'branch',
  'sales/daily': 'calendar',
  'inventory/valuation': 'currency',
  'inventory/turnover': 'transfer',
  'inventory/no-movement': 'pause',
  'inventory/stockouts': 'alert',
  'purchasing/by-supplier': 'truck',
  'purchasing/to-receive': 'package',
  'finance/aging': 'wallet',
  'finance/cash-flow': 'arrow-diagonal',
  'finance/gross-profit': 'percent',
  'fiscal/vat-books': 'document',
  'fiscal/cancelled': 'close',
  'fiscal/unissued': 'seal',
  audit: 'eye',
};

/**
 * The app menu while the user is in Reportes: one group per area they may see, one item per report (a report that needs one more
 * permission, such as gross profit with costs, only with it).
 */
export function reportsNavGroups(can: (permission: string) => boolean): NavGroup[] {
  return REPORTS_AREAS.filter((area) => canSeeReportsArea(area, can))
    .map((area) => ({
      label: area.label,
      items: (REPORTS_PAGES[area.key] ?? [])
        .filter((page) => !page.permission || can(page.permission))
        .map((page) => ({ key: page.path, label: page.label, icon: PAGE_ICONS[page.path] ?? area.icon, route: `/reports/${page.path}` })),
    }))
    .filter((group) => group.items.length > 0);
}
