import type { Permission } from '@rodasoft/domain';

/** One tab of the CRM section: its route and who sees it. */
export interface CrmTab {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/crm`. */
  path: string;
  /** The tab is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
}

/** The tabs of the CRM section, in the order of the Figma frames. */
export const CRM_TABS: readonly CrmTab[] = [
  { key: 'customers', label: 'Clientes', path: 'customers', permissions: ['crm.customers.view'] },
  { key: 'opportunities', label: 'Oportunidades', path: 'opportunities', permissions: ['crm.opportunities.view', 'crm.opportunities.manage'] },
  { key: 'follow-up', label: 'Seguimiento', path: 'follow-up', permissions: ['crm.activities.manage'] },
  { key: 'segments', label: 'Segmentos', path: 'segments', permissions: ['crm.segments.manage'] },
  // balances and credit conditions are for who manages customers, not for a cashier who only looks one up
  { key: 'credits', label: 'Créditos', path: 'credits', permissions: ['crm.customers.manage'] },
];

export const canSeeCrmTab = (tab: CrmTab, can: (permission: string) => boolean): boolean => tab.permissions.some(can);
