/** One tab of the online store section: its route under `/store` and who sees it. */
export interface StoreTab {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  path: string;
  permission: string;
}

export const STORE_TABS: readonly StoreTab[] = [
  { key: 'orders', label: 'Pedidos web', path: 'orders', permission: 'store.orders.manage' },
  { key: 'delivery', label: 'Envíos y retiro', path: 'delivery', permission: 'store.settings.manage' },
  { key: 'payment', label: 'Cobro', path: 'payment', permission: 'store.settings.manage' },
  { key: 'content', label: 'Contenido web', path: 'content', permission: 'store.content.manage' },
];
