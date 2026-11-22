import { Route } from '@angular/router';
import { purchasingHomeRedirect, requiresPurchasingPermission, requiresPurchasingTab } from './purchasing-permission.guard';
import { PURCHASING_TABS } from './purchasing-tabs';

const mayManageSuppliers = requiresPurchasingPermission('purchasing.suppliers.manage', 'No tienes permiso para gestionar proveedores.', '/purchasing/suppliers');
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
