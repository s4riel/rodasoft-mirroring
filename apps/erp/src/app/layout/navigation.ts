import type { NavGroup } from '@rodasoft/ui';

/** ERP menu: 3 groups as in the Figma library (Sidebar Current=…). */
export const ERP_NAV: NavGroup[] = [
  {
    label: 'Operación diaria',
    items: [
      { key: 'home', label: 'Inicio', icon: 'home', route: '/' },
      { key: 'sales', label: 'Ventas y POS', icon: 'cart', route: '/sales' },
      { key: 'invoicing', label: 'Facturación', icon: 'invoice', route: '/invoicing' },
      { key: 'inventory', label: 'Inventario', icon: 'inventory', route: '/inventory' },
      { key: 'purchasing', label: 'Compras', icon: 'purchases', route: '/purchasing' },
    ],
  },
  {
    label: 'Clientes y finanzas',
    items: [
      { key: 'crm', label: 'CRM', icon: 'user', route: '/crm' },
      { key: 'accounting', label: 'Contabilidad', icon: 'accounting', route: '/accounting' },
    ],
  },
  {
    label: 'Canales y control',
    items: [
      { key: 'store', label: 'Tienda en línea', icon: 'store', route: '/store' },
      { key: 'reports', label: 'Reportes', icon: 'reports', route: '/reports' },
      { key: 'settings', label: 'Configuración', icon: 'settings', route: '/settings' },
    ],
  },
];

/**
 * Menu items that depend on permissions: the item shows to whoever holds at least one permission of its module (`sales.*`, `crm.*`…).
 * An item that is not listed (Inicio) always shows. The API still checks every request: this only keeps the menu honest.
 */
export const NAV_MODULE_PERMISSIONS: Readonly<Record<string, string>> = {
  sales: 'sales.',
  invoicing: 'invoicing.',
  inventory: 'inventory.',
  purchasing: 'purchasing.',
  crm: 'crm.',
  accounting: 'accounting.',
  store: 'store.',
  reports: 'reports.',
  settings: 'settings.',
};

/** Whether the menu item shows for these permissions; with no context loaded yet everything shows. */
export function navItemVisible(key: string | undefined, permissions: ReadonlySet<string> | null): boolean {
  const prefix = key ? NAV_MODULE_PERMISSIONS[key] : undefined;
  if (!prefix || !permissions) return true;
  for (const permission of permissions) if (permission.startsWith(prefix)) return true;
  return false;
}
