import type { Permission } from '@rodasoft/domain';

/** One area of the reports section: its route and who sees it. */
export interface ReportsArea {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/reports`. */
  path: string;
  /** The area is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
}

/** The areas of the section, each guarded by its own permission (`reports.<area>.view`; the audit log keeps `audit.view`). */
export const REPORTS_AREAS: readonly ReportsArea[] = [
  { key: 'sales', label: 'Ventas', path: 'sales', permissions: ['reports.sales.view'] },
  { key: 'inventory', label: 'Inventario', path: 'inventory', permissions: ['reports.inventory.view'] },
  { key: 'purchasing', label: 'Compras', path: 'purchasing', permissions: ['reports.purchasing.view'] },
  { key: 'finance', label: 'Finanzas', path: 'finance', permissions: ['reports.finance.view'] },
  { key: 'fiscal', label: 'Fiscal', path: 'fiscal', permissions: ['reports.fiscal.view'] },
  { key: 'audit', label: 'Auditoría', path: 'audit', permissions: ['audit.view'] },
];

export const canSeeReportsArea = (area: ReportsArea, can: (permission: string) => boolean): boolean => area.permissions.some(can);
