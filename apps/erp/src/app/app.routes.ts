import { isDevMode } from '@angular/core';
import { Route } from '@angular/router';
import { authGuard, guestGuard } from './core/auth/auth.guard';
import { requiresSalesTab } from './features/sales/sales-permission.guard';
import { IMPORTS_TAB, ORDERS_TAB as PURCHASE_ORDERS_TAB } from './features/purchasing/purchasing-tabs';
import { requiresPurchasingTab } from './features/purchasing/purchasing-permission.guard';
import { RECEIVABLES_TAB } from './features/accounting/accounting-tabs';
import { requiresAccountingTab } from './features/accounting/accounting-permission.guard';
import { ORDERS_TAB, POS_TAB, QUOTES_TAB } from './features/sales/sales-tabs';
import { ShellComponent } from './layout/shell.component';
import { requiresStoreContent } from './features/store-content/store-content.guard';
import type { PlaceholderLink } from './features/module-placeholder/module-placeholder.page';

const t = (s: string) => `${s} · ERP`;

const modulePlaceholder = (path: string, title: string, sprint: string, links: PlaceholderLink[] = []): Route => ({
  path,
  title: t(title),
  data: { title, sprint, links },
  loadComponent: () =>
    import('./features/module-placeholder/module-placeholder.page').then((m) => m.ModulePlaceholderPage),
});

export const routes: Route[] = [
  {
    path: 'login',
    title: t('Iniciar sesión'),
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'access-pending',
    title: t('Solicitud de acceso'),
    loadComponent: () => import('./features/auth/access-pending.page').then((m) => m.AccessPendingPage),
  },
  {
    path: 'auth/callback',
    loadComponent: () => import('./features/auth/google-callback.page').then((m) => m.GoogleCallbackPage),
  },
  {
    // VP-03 · the POS is full screen: declared next to the shell, not inside it, so it has no sidebar (HU-VEN-02)
    path: 'sales/pos',
    title: t(POS_TAB.label),
    canActivate: [authGuard, requiresSalesTab(POS_TAB)],
    loadComponent: () => import('./features/sales/pos/pos.page').then((m) => m.PosPage),
  },
  {
    // HU-VEN-17 · the printed copy of a quote ("Descargar PDF") opens in its own tab, outside the shell
    path: 'sales/quotes/:id/print',
    title: t('Cotización'),
    canActivate: [authGuard, requiresSalesTab(QUOTES_TAB)],
    loadComponent: () => import('./features/sales/quotes/quote-print.page').then((m) => m.QuotePrintPage),
  },
  {
    // HU-VEN-20 · the dispatch order of an order ("Imprimir orden de despacho") opens in its own tab, outside the shell
    path: 'sales/orders/:id/print',
    title: t('Orden de despacho'),
    canActivate: [authGuard, requiresSalesTab(ORDERS_TAB)],
    loadComponent: () => import('./features/sales/orders/order-print.page').then((m) => m.OrderPrintPage),
  },
  {
    // HU-CON-03 · the receipt of a collection ("Imprimir recibo") opens in its own tab, outside the shell
    path: 'accounting/collections/:id/print',
    title: t('Recibo de cobro'),
    canActivate: [authGuard, requiresAccountingTab(RECEIVABLES_TAB)],
    loadComponent: () => import('./features/accounting/receivables/collection-print.page').then((m) => m.CollectionPrintPage),
  },
  {
    // HU-COM-10 · the printed purchase order opens in its own tab, outside the shell
    path: 'purchasing/orders/:id/print',
    title: t('Orden de compra'),
    canActivate: [authGuard, requiresPurchasingTab(PURCHASE_ORDERS_TAB)],
    loadComponent: () => import('./features/purchasing/orders/order-print.page').then((m) => m.PurchaseOrderPrintPage),
  },
  {
    // HU-COM-16 · the printed import file opens in its own tab, outside the shell
    path: 'purchasing/imports/:id/print',
    title: t('Expediente de importación'),
    canActivate: [authGuard, requiresPurchasingTab(IMPORTS_TAB)],
    loadComponent: () => import('./features/purchasing/imports/import-print.page').then((m) => m.ImportPrintPage),
  },
  {
    // HU-VEN-11 · the printable receipt of a sale opens in its own tab, outside the shell: only the receipt is on the page
    path: 'sales/receipts/:saleId/print',
    title: t('Comprobante'),
    canActivate: [authGuard, requiresSalesTab(POS_TAB)],
    loadComponent: () => import('./features/sales/receipts/receipt-print.page').then((m) => m.ReceiptPrintPage),
  },
  {
    // HU-REP-07 · the daily sales report on paper opens in its own tab from the cash-register close, outside the shell
    path: 'reports/sales/daily/print',
    title: t('Reporte diario de ventas'),
    canActivate: [authGuard],
    loadComponent: () => import('./features/reports/sales/daily-print.page').then((m) => m.DailyPrintPage),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', title: t('Inicio'), loadComponent: () => import('./features/home/home.page').then((m) => m.HomePage) },
      {
        path: 'sales',
        loadChildren: () => import('./features/sales/sales.routes').then((m) => m.SALES_ROUTES),
      },
      {
        path: 'invoicing',
        loadChildren: () => import('./features/invoicing/invoicing.routes').then((m) => m.INVOICING_ROUTES),
      },
      {
        path: 'inventory',
        loadChildren: () => import('./features/inventory/inventory.routes').then((m) => m.INVENTORY_ROUTES),
      },
      {
        path: 'purchasing',
        loadChildren: () => import('./features/purchasing/purchasing.routes').then((m) => m.PURCHASING_ROUTES),
      },
      {
        path: 'crm',
        loadChildren: () => import('./features/crm/crm.routes').then((m) => m.CRM_ROUTES),
      },
      {
        path: 'accounting',
        loadChildren: () => import('./features/accounting/accounting.routes').then((m) => m.ACCOUNTING_ROUTES),
      },
      {
        path: 'store/content',
        title: t('Contenido web'),
        canActivate: [requiresStoreContent],
        loadComponent: () => import('./features/store-content/store-content.page').then((m) => m.StoreContentPage),
      },
      modulePlaceholder('store', 'Tienda en línea', 'S3 (30 nov–13 dic)', [{ label: 'Contenido web', path: '/store/content', permission: 'store.content.manage' }]),
      {
        path: 'reports',
        loadChildren: () => import('./features/reports/reports.routes').then((m) => m.REPORTS_ROUTES),
      },
      {
        path: 'account',
        title: t('Mi cuenta'),
        loadComponent: () => import('./features/account/account.page').then((m) => m.AccountPage),
      },
      {
        path: 'settings',
        loadChildren: () => import('./features/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
    ],
  },
  {
    // Component catalog, development only (compare against the Figma Design System)
    path: 'design-system',
    title: t('Design System'),
    canMatch: [() => isDevMode()],
    loadComponent: () => import('./features/design-system/design-system.page').then((m) => m.DesignSystemPage),
  },
  { path: '**', redirectTo: '' },
];
