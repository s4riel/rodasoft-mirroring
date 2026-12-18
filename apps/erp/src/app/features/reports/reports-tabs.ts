import type { Permission } from '@rodasoft/domain';
import type { IconName } from '@rodasoft/ui';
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
