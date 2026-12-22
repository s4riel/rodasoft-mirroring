import { inject } from '@angular/core';
import { CanActivateFn, RedirectFunction, Route, Router } from '@angular/router';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { STORE_TABS, StoreTab } from './store-tabs';

/** Guard of a store tab: a shortcut only, the API checks the permission on every request. */
export function requiresStoreTab(tab: StoreTab): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context() || context.permissions().has(tab.permission)) return true;
    inject(ToastService).warning('No tienes permiso para acceder a esta sección de la tienda.');
    return inject(Router).createUrlTree(['/']);
  };
}

/** `/store` opens the first tab the user may see, or home when there is none. */
export const storeHomeRedirect: RedirectFunction = () => {
  const context = inject(ContextStore);
  if (!context.context()) return `/store/${STORE_TABS[0].path}`;
  const first = STORE_TABS.find((tab) => context.permissions().has(tab.permission));
  return first ? `/store/${first.path}` : '/';
};

const BUILT: Record<string, Pick<Route, 'loadComponent' | 'children'>> = {
  orders: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./orders/web-orders.page').then((m) => m.WebOrdersPage) },
      { path: ':id', title: 'Pedido web · ERP', loadComponent: () => import('./orders/web-order-detail.page').then((m) => m.WebOrderDetailPage) },
    ],
  },
  delivery: { loadComponent: () => import('./delivery/delivery.page').then((m) => m.DeliveryPage) },
  payment: { loadComponent: () => import('./payment/payment.page').then((m) => m.PaymentPage) },
  content: { loadComponent: () => import('../store-content/store-content.page').then((m) => m.StoreContentPage) },
};

export const STORE_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./store-layout.page').then((m) => m.StoreLayoutPage),
    children: [
      { path: '', pathMatch: 'full', redirectTo: storeHomeRedirect },
      ...STORE_TABS.map((tab) => ({ path: tab.path, title: `${tab.label} · ERP`, canActivate: [requiresStoreTab(tab)], ...BUILT[tab.key] })),
    ],
  },
];
