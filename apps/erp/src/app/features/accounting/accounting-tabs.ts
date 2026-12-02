import type { Permission } from '@rodasoft/domain';

/** One tab of the accounting section: its route and who sees it. */
export interface AccountingTab {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/accounting`. */
  path: string;
  /** The tab is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
}

/** The tabs of this block; later blocks add theirs (entries, books, closes). */
export const ACCOUNTING_TABS: readonly AccountingTab[] = [
  { key: 'accounts', label: 'Plan de cuentas', path: 'accounts', permissions: ['accounting.accounts.view', 'accounting.entries.view'] },
  { key: 'fiscal-years', label: 'Gestiones', path: 'fiscal-years', permissions: ['accounting.settings.manage', 'accounting.entries.view'] },
  { key: 'settings', label: 'Configuración', path: 'settings', permissions: ['accounting.settings.manage'] },
];

export const canSeeAccountingTab = (tab: AccountingTab, can: (permission: string) => boolean): boolean => tab.permissions.some(can);
