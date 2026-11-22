import type { Permission } from '@rodasoft/domain';

/** One tab of the purchasing section: its route, who sees it, and the story that fills it. */
export interface PurchasingTab {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/purchasing`. */
  path: string;
  /** The tab is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
  /** The story that builds the screen, shown by the placeholder until then. */
  story: string;
}

/** The six tabs of Figma CO-00, in its order. Suppliers and orders are built; the others are placeholders until their story. */
export const PURCHASING_TABS: readonly PurchasingTab[] = [
  { key: 'suppliers', label: 'Proveedores', path: 'suppliers', permissions: ['purchasing.suppliers.view'], story: 'HU-COM-07' },
  { key: 'orders', label: 'Órdenes de compra', path: 'orders', permissions: ['purchasing.orders.view'], story: 'HU-COM-09' },
  { key: 'receipts', label: 'Recepción', path: 'receipts', permissions: ['purchasing.receipts.record'], story: 'HU-COM-13' },
  { key: 'imports', label: 'Importaciones', path: 'imports', permissions: ['purchasing.imports.manage'], story: 'HU-COM-15' },
  { key: 'invoices', label: 'Facturas de compra', path: 'invoices', permissions: ['purchasing.invoices.record'], story: 'HU-COM-18' },
  { key: 'payables', label: 'Cuentas por pagar', path: 'payables', permissions: ['purchasing.payments.manage'], story: 'HU-COM-20' },
];

export const SUPPLIERS_TAB: PurchasingTab = PURCHASING_TABS[0];
export const ORDERS_TAB: PurchasingTab = PURCHASING_TABS[1];

export const canSeePurchasingTab = (tab: PurchasingTab, can: (permission: string) => boolean): boolean => tab.permissions.some(can);
