/**
 * ERP permission catalog. Key format: `<module>.<resource>.<action>`.
 * This file is the source of truth: the seed inserts the keys into the DB, the backend enforces
 * them with @RequirePermissions() and the ERP hides actions with *rsCan.
 * Values are the Spanish labels shown in the Roles screen (UI content).
 */
export const PERMISSIONS = {
  // Settings and audit
  'settings.company.view': 'Ver datos de la empresa',
  'settings.company.edit': 'Editar datos de la empresa',
  'settings.users.view': 'Ver usuarios',
  'settings.users.manage': 'Habilitar, desactivar y asignar roles',
  'settings.roles.manage': 'Crear y editar roles',
  'settings.branches.manage': 'Gestionar sucursales y almacenes',
  'settings.taxes.manage': 'Gestionar impuestos y tipo de cambio',
  'settings.numbering.manage': 'Gestionar numeración de documentos',
  'settings.integrations.manage': 'Gestionar integraciones',
  'settings.backups.view': 'Ver respaldos',
  'settings.backups.manage': 'Descargar y ejecutar respaldos',
  'audit.view': 'Ver registro de auditoría',

  // Inventory
  'inventory.products.view': 'Ver productos y stock',
  'inventory.products.edit': 'Crear y editar productos',
  'inventory.products.deactivate': 'Desactivar y reactivar productos',
  'inventory.products.delete': 'Eliminar productos',
  'inventory.costs.view': 'Ver costos',
  'inventory.adjustments.create': 'Registrar ajustes de inventario',
  'inventory.adjustments.approve': 'Aprobar ajustes de inventario',
  'inventory.transfers.create': 'Crear transferencias',
  'inventory.transfers.approve': 'Aprobar transferencias sobre el límite',
  'inventory.transfers.receive': 'Recibir transferencias',
  'inventory.products.import': 'Importar productos desde Excel',
  'inventory.products.export': 'Exportar productos a Excel',
  'inventory.equivalences.link': 'Vincular equivalencias',
  'inventory.equivalences.approve': 'Aprobar equivalencias',
  'inventory.warehouses.manage': 'Gestionar almacenes',
  'inventory.kardex.view': 'Consultar kardex',

  // Sales and POS
  'sales.pos.use': 'Vender en el punto de venta',
  'sales.history.view-all': 'Ver todas las ventas realizadas',
  'sales.cash-register.open': 'Abrir y cerrar caja',
  'sales.cash-register.review': 'Revisar diferencias de caja',
  'sales.cash-expenses.approve': 'Aprobar egresos de caja',
  'sales.quotes.manage': 'Gestionar cotizaciones',
  'sales.orders.manage': 'Gestionar pedidos',
  'sales.discounts.apply': 'Aplicar descuentos dentro del límite del rol',
  'sales.discounts.approve': 'Aprobar descuentos fuera del límite',
  'sales.cancellations.request': 'Solicitar anulación de una venta',
  'sales.cancellations.approve': 'Aprobar anulaciones',
  'sales.returns.manage': 'Registrar devoluciones',
  'sales.returns.approve': 'Aprobar devoluciones',
  'sales.prices.edit': 'Editar precios',
  'sales.customers.manage': 'Gestionar clientes del POS, su descuento y su crédito',

  // SIAT invoicing
  'invoicing.invoices.view': 'Ver facturas',
  'invoicing.invoices.issue': 'Emitir facturas',
  'invoicing.notes.issue': 'Emitir notas de crédito y débito',
  'invoicing.contingency.manage': 'Activar contingencia y regularizar',
  'invoicing.nit-exception.approve': 'Aprobar emisión con excepción de NIT',
  'invoicing.settings.manage': 'Firma, credenciales, puntos de venta y homologación',
  'invoicing.vat-books.view': 'Ver libros IVA',
  'invoicing.vat-books.close': 'Cerrar períodos',
  'invoicing.production.enable': 'Pasar a producción',

  // Purchasing
  'purchasing.suppliers.view': 'Ver proveedores',
  'purchasing.suppliers.manage': 'Gestionar proveedores',
  'purchasing.orders.view': 'Ver órdenes de compra',
  'purchasing.orders.create': 'Crear órdenes de compra',
  'purchasing.orders.approve': 'Aprobar órdenes de compra',
  'purchasing.receipts.view': 'Ver recepciones',
  'purchasing.receipts.record': 'Registrar recepciones',
  'purchasing.imports.view': 'Ver expedientes de importación',
  'purchasing.imports.manage': 'Gestionar importaciones y prorrateo',
  'purchasing.invoices.view': 'Ver facturas de compra',
  'purchasing.invoices.record': 'Registrar facturas de compra',
  'purchasing.payables.view': 'Ver cuentas por pagar',
  'purchasing.payments.manage': 'Programar y registrar pagos',

  // CRM
  'crm.customers.view': 'Ver clientes',
  'crm.customers.manage': 'Crear y editar clientes',
  'crm.customers.view-all': 'Ver los clientes de todos los vendedores',
  'crm.customers.import': 'Importar clientes desde Excel',
  'crm.credit.approve': 'Definir plazo de crédito y descuento de un cliente',
  'crm.opportunities.view': 'Ver oportunidades',
  'crm.opportunities.manage': 'Gestionar oportunidades',
  'crm.activities.manage': 'Registrar y gestionar actividades de seguimiento',
  'crm.activities.view-all': 'Ver el seguimiento de todos los vendedores',
  'crm.segments.manage': 'Gestionar y exportar segmentos de clientes',

  // Accounting
  'accounting.entries.view': 'Ver asientos y libros',
  'accounting.entries.create': 'Registrar asientos manuales',
  'accounting.entries.post': 'Contabilizar comprobantes',
  'accounting.entries.reverse': 'Revertir comprobantes',
  'accounting.reports.view': 'Ver libros y reportes contables',
  'accounting.receivables.view': 'Ver cuentas por cobrar',
  'accounting.receivables.collect': 'Registrar cobros',
  'accounting.banks.view': 'Ver bancos y movimientos bancarios',
  'accounting.banks.manage': 'Gestionar cuentas bancarias, movimientos y extractos',
  'accounting.banks.reconcile': 'Conciliar bancos',
  'accounting.legalBooks.export': 'Generar los libros legales para el notario',
  'accounting.assets.view': 'Ver activos fijos y depreciación',
  'accounting.assets.manage': 'Gestionar activos fijos, depreciar y dar de baja',
  'accounting.taxes.view': 'Ver el calendario tributario, las declaraciones y las retenciones',
  'accounting.taxes.manage': 'Presentar y pagar declaraciones, generar la provisión del IUE y recibir recordatorios',
  'accounting.closings.manage': 'Cerrar períodos contables',
  'accounting.accounts.view': 'Ver plan de cuentas',
  'accounting.accounts.manage': 'Gestionar plan de cuentas',
  'accounting.settings.manage': 'Configuración contable',

  // Store and reports
  'store.settings.manage': 'Configurar envíos, retiro y cobro de la tienda',
  'store.orders.manage': 'Gestionar pedidos en línea',
  'store.content.manage': 'Gestionar catálogo y contenido web',
  'store.catalog.manage': 'Publicar, ocultar y destacar productos en la tienda',
  'reports.sales.view': 'Ver reportes de ventas',
  'reports.inventory.view': 'Ver reportes de inventario',
  'reports.purchasing.view': 'Ver reportes de compras',
  'reports.finance.view': 'Ver reportes financieros',
  'reports.fiscal.view': 'Ver reportes fiscales',
} as const;

/** Spanish label of each permission module (first segment of the key), as the Roles matrix groups them. */
export const PERMISSION_MODULE_LABELS: Readonly<Record<string, string>> = {
  settings: 'Configuración',
  audit: 'Auditoría',
  inventory: 'Inventario',
  sales: 'Ventas y POS',
  invoicing: 'Facturación',
  purchasing: 'Compras',
  crm: 'CRM',
  accounting: 'Contabilidad',
  store: 'Tienda en línea',
  reports: 'Reportes',
};

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

/** One report permission per area (the Audit area is protected by `audit.view`). */
const REPORT_PERMISSIONS = [
  'reports.sales.view',
  'reports.inventory.view',
  'reports.purchasing.view',
  'reports.finance.view',
  'reports.fiscal.view',
] as const satisfies readonly Permission[];

/**
 * Permission keys that were replaced by finer ones. The permission sync grants the replacements to every role that held the
 * old key and then removes it (the one case where a key leaves the catalog).
 */
export const PERMISSION_REPLACEMENTS: Readonly<Record<string, readonly Permission[]>> = {
  'reports.view': REPORT_PERMISSIONS,
};

const byPrefix = (...prefixes: string[]): Permission[] =>
  ALL_PERMISSIONS.filter((p) => prefixes.some((prefix) => p.startsWith(prefix)));

/** Default roles (editable in Settings → Roles). Pending validation with the client. `name` is the Spanish display name. */
export const DEFAULT_ROLES: Record<string, { name: string; permissions: Permission[] }> = {
  admin: { name: 'Administrador', permissions: ALL_PERMISSIONS },
  management: {
    name: 'Gerencia',
    // the backup file holds the data of every company: only the administrator downloads or runs it
    permissions: ALL_PERMISSIONS.filter((p) => !p.startsWith('settings.roles') && p !== 'settings.backups.manage'),
  },
  cashier: {
    name: 'Cajero',
    permissions: [
      'inventory.products.view',
      'sales.pos.use',
      'sales.cash-register.open',
      'sales.quotes.manage',
      'sales.orders.manage',
      'sales.cancellations.request',
      'sales.returns.manage',
      'invoicing.invoices.view',
      'invoicing.invoices.issue',
      'crm.customers.view',
    ],
  },
  seller: {
    name: 'Vendedor',
    permissions: [
      'inventory.products.view',
      'sales.pos.use',
      'sales.quotes.manage',
      'sales.orders.manage',
      'store.orders.manage',
      'crm.customers.view',
      'crm.customers.manage',
      'crm.opportunities.view',
      'crm.opportunities.manage',
      'crm.activities.manage',
    ],
  },
  warehouse: {
    name: 'Almacén',
    // the story role "Almacén / Compras" also prepares purchase orders; approving them is Management's
    permissions: ([
      ...byPrefix('inventory.'),
      'reports.inventory.view',
      'purchasing.receipts.view',
      'purchasing.receipts.record',
      'purchasing.imports.view',
      'purchasing.suppliers.view',
      'purchasing.orders.view',
      'purchasing.orders.create',
    ] as Permission[]).filter(
      (p) => !['inventory.costs.view', 'inventory.adjustments.approve', 'inventory.transfers.approve', 'inventory.equivalences.approve', 'inventory.warehouses.manage'].includes(p),
    ),
  },
  accountant: {
    name: 'Contador',
    permissions: [
      ...byPrefix('accounting.', 'invoicing.').filter((p) => p !== 'invoicing.production.enable'),
      'purchasing.suppliers.view',
      'purchasing.orders.view',
      'purchasing.receipts.view',
      'purchasing.imports.view',
      'purchasing.imports.manage',
      'purchasing.invoices.view',
      'purchasing.invoices.record',
      'purchasing.payables.view',
      'purchasing.payments.manage',
      'sales.cash-register.review',
      'inventory.products.view',
      'inventory.costs.view',
      'inventory.kardex.view',
      ...REPORT_PERMISSIONS,
    ],
  },
};

/** A role holding both can manage people and roles: the company must always keep at least one active user with it (`LAST_ADMIN`). */
export const ADMIN_PERMISSIONS: readonly Permission[] = ['settings.users.manage', 'settings.roles.manage'];

export function hasAll(granted: Iterable<string>, required: Permission[]): boolean {
  const set = new Set(granted);
  return required.every((p) => set.has(p));
}
