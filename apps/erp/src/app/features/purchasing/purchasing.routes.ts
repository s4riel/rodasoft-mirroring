import { Route } from '@angular/router';
import { purchasingHomeRedirect, requiresPurchasingPermission, requiresPurchasingTab } from './purchasing-permission.guard';
import { PURCHASING_TABS } from './purchasing-tabs';

const mayManageSuppliers = requiresPurchasingPermission('purchasing.suppliers.manage', 'No tienes permiso para gestionar proveedores.', '/purchasing/suppliers');
const mayRecordReceipts = requiresPurchasingPermission('purchasing.receipts.record', 'No tienes permiso para registrar recepciones.', '/purchasing/receipts');
const mayManageImports = requiresPurchasingPermission('purchasing.imports.manage', 'No tienes permiso para gestionar importaciones.', '/purchasing/imports');
const mayPay = requiresPurchasingPermission('purchasing.payments.manage', 'No tienes permiso para registrar pagos.', '/purchasing/payables');
const mayRecordInvoices = requiresPurchasingPermission('purchasing.invoices.record', 'No tienes permiso para registrar facturas de compra.', '/purchasing/invoices');
const mayCreateOrders = requiresPurchasingPermission('purchasing.orders.create', 'No tienes permiso para crear órdenes de compra.', '/purchasing/orders');

/** Screens already built; every other tab is a placeholder until its story fills it (see `PURCHASING_TABS`). */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent' | 'children'>> = {
  suppliers: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./suppliers/suppliers.page').then((m) => m.SuppliersPage) },
      {
        path: 'new',
        title: 'Nuevo proveedor · ERP',
        canActivate: [mayManageSuppliers],
        loadComponent: () => import('./suppliers/supplier-form.page').then((m) => m.SupplierFormPage),
      },
      {
        path: ':id/edit',
        title: 'Editar proveedor · ERP',
        canActivate: [mayManageSuppliers],
        loadComponent: () => import('./suppliers/supplier-form.page').then((m) => m.SupplierFormPage),
      },
      { path: ':id', title: 'Proveedor · ERP', loadComponent: () => import('./suppliers/supplier-detail.page').then((m) => m.SupplierDetailPage) },
    ],
  },
  orders: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./orders/orders.page').then((m) => m.PurchaseOrdersPage) },
      {
        path: 'new',
        title: 'Nueva orden de compra · ERP',
        canActivate: [mayCreateOrders],
        loadComponent: () => import('./orders/order-form.page').then((m) => m.PurchaseOrderFormPage),
      },
      {
        path: ':id/edit',
        title: 'Editar orden de compra · ERP',
        canActivate: [mayCreateOrders],
        loadComponent: () => import('./orders/order-form.page').then((m) => m.PurchaseOrderFormPage),
      },
      { path: ':id', title: 'Orden de compra · ERP', loadComponent: () => import('./orders/order-detail.page').then((m) => m.PurchaseOrderDetailPage) },
    ],
  },
  imports: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./imports/imports.page').then((m) => m.ImportsPage) },
      { path: ':id/costs', title: 'Costos de importación · ERP', canActivate: [mayManageImports], loadComponent: () => import('./imports/import-costs.page').then((m) => m.ImportCostsPage) },
      { path: ':id/apportionment', title: 'Prorrateo · ERP', canActivate: [mayManageImports], loadComponent: () => import('./imports/import-apportionment.page').then((m) => m.ImportApportionmentPage) },
      { path: ':id', title: 'Expediente de importación · ERP', loadComponent: () => import('./imports/import-detail.page').then((m) => m.ImportDetailPage) },
    ],
  },
  payables: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./payables/payables.page').then((m) => m.PayablesPage) },
      { path: 'payments/new', title: 'Registrar pago · ERP', canActivate: [mayPay], loadComponent: () => import('./payables/payment-form.page').then((m) => m.PaymentFormPage) },
      { path: 'payments/:id', title: 'Pago · ERP', loadComponent: () => import('./payables/payment-detail.page').then((m) => m.PaymentDetailPage) },
      { path: 'suppliers/:id', title: 'Estado de cuenta · ERP', loadComponent: () => import('./payables/supplier-statement.page').then((m) => m.SupplierStatementPage) },
    ],
  },
  invoices: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./invoices/invoices.page').then((m) => m.PurchaseInvoicesPage) },
      {
        path: 'new',
        title: 'Registrar factura de compra · ERP',
        canActivate: [mayRecordInvoices],
        loadComponent: () => import('./invoices/invoice-form.page').then((m) => m.PurchaseInvoiceFormPage),
      },
      {
        path: ':id/edit',
        title: 'Editar factura de compra · ERP',
        canActivate: [mayRecordInvoices],
        loadComponent: () => import('./invoices/invoice-form.page').then((m) => m.PurchaseInvoiceFormPage),
      },
      { path: ':id', title: 'Factura de compra · ERP', loadComponent: () => import('./invoices/invoice-detail.page').then((m) => m.PurchaseInvoiceDetailPage) },
    ],
  },
  receipts: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./receipts/receipts.page').then((m) => m.ReceiptsPage) },
      {
        path: 'new',
        title: 'Nueva recepción · ERP',
        canActivate: [mayRecordReceipts],
        loadComponent: () => import('./receipts/receipt-form.page').then((m) => m.ReceiptFormPage),
      },
      { path: ':id', title: 'Recepción · ERP', loadComponent: () => import('./receipts/receipt-detail.page').then((m) => m.ReceiptDetailPage) },
    ],
  },
};

/**
 * The tab route is guarded with the tab's permissions, so a screen the user cannot use is not reachable by typing its URL either.
 * The print page of an order is routed next to the shell in `app.routes.ts`.
 */
const tabRoutes: Route[] = PURCHASING_TABS.map((tab) => ({
  path: tab.path,
  title: `${tab.label} · ERP`,
  canActivate: [requiresPurchasingTab(tab)],
  data: { title: tab.label, sprint: `la historia ${tab.story}` },
  ...(BUILT_TABS[tab.key] ?? {
    loadComponent: () => import('../module-placeholder/module-placeholder.page').then((m) => m.ModulePlaceholderPage),
  }),
}));

export const PURCHASING_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./purchasing-layout.page').then((m) => m.PurchasingLayoutPage),
    children: [{ path: '', pathMatch: 'full', redirectTo: purchasingHomeRedirect }, ...tabRoutes],
  },
];
