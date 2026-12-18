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

/** The tabs of the section; later blocks add theirs (books, closes). */
export const ACCOUNTING_TABS: readonly AccountingTab[] = [
  { key: 'summary', label: 'Resumen', path: 'summary', permissions: ['accounting.reports.view'] },
  { key: 'accounts', label: 'Plan de cuentas', path: 'accounts', permissions: ['accounting.accounts.view', 'accounting.entries.view'] },
  { key: 'fiscal-years', label: 'Gestiones', path: 'fiscal-years', permissions: ['accounting.settings.manage', 'accounting.entries.view'] },
  { key: 'settings', label: 'Configuración', path: 'settings', permissions: ['accounting.settings.manage'] },
  { key: 'entries', label: 'Libro diario', path: 'entries', permissions: ['accounting.entries.view'] },
  { key: 'pending', label: 'En espera', path: 'pending', permissions: ['accounting.entries.view'] },
  { key: 'ledger', label: 'Libro mayor', path: 'ledger', permissions: ['accounting.reports.view'] },
  { key: 'trial-balance', label: 'Sumas y saldos', path: 'trial-balance', permissions: ['accounting.reports.view'] },
  { key: 'statements', label: 'Estados financieros', path: 'statements', permissions: ['accounting.reports.view'] },
  { key: 'legal-books', label: 'Libros legales', path: 'legal-books', permissions: ['accounting.legalBooks.export'] },
  { key: 'opening', label: 'Apertura', path: 'opening', permissions: ['accounting.entries.view', 'accounting.entries.create'] },
  { key: 'closings', label: 'Cierres', path: 'closings', permissions: ['accounting.entries.view', 'accounting.closings.manage'] },
  { key: 'receivables', label: 'Cobranzas', path: 'receivables', permissions: ['accounting.receivables.view'] },
  { key: 'banks', label: 'Bancos', path: 'banks', permissions: ['accounting.banks.view'] },
  { key: 'assets', label: 'Activos fijos', path: 'assets', permissions: ['accounting.assets.view'] },
  { key: 'taxes', label: 'Impuestos', path: 'taxes', permissions: ['accounting.taxes.view'] },
];

/** The screens of receivables that are not tabs, guarded by the same tab: seeing them needs the view permission, collecting needs the collect one. */
export const COLLECT_TAB: AccountingTab = { key: 'collect', label: 'Registrar cobro', path: 'receivables', permissions: ['accounting.receivables.collect'] };
export const RECEIVABLES_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'receivables') as AccountingTab;

/** The banks screens that are not the tab itself (movements, statements, one account) answer to the same tab. */
export const BANKS_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'banks') as AccountingTab;

export const canSeeAccountingTab = (tab: AccountingTab, can: (permission: string) => boolean): boolean => tab.permissions.some(can);

/** The fixed assets screens that are not the tab itself (one asset, the depreciation) answer to the same tab. */
export const ASSETS_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'assets') as AccountingTab;

/** The tax return screens (one form of one period) answer to the same tab. */
export const TAXES_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'taxes') as AccountingTab;

/** The year-end close (one fiscal year) answers to the same tab as the monthly close. */
export const CLOSINGS_TAB = ACCOUNTING_TABS.find((tab) => tab.key === 'closings') as AccountingTab;
