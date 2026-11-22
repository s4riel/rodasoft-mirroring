import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { PurchasingLayoutPage } from './purchasing-layout.page';
import { purchasingHomeRedirect, requiresPurchasingPermission, requiresPurchasingTab } from './purchasing-permission.guard';
import { PURCHASING_TABS } from './purchasing-tabs';
import { PURCHASING_ROUTES } from './purchasing.routes';

@Component({ template: '<p>page</p>' })
class StubPage {}

const BUYER = ['purchasing.suppliers.view', 'purchasing.orders.view', 'purchasing.orders.create'];
const EVERYTHING = [...BUYER, 'purchasing.suppliers.manage', 'purchasing.receipts.record', 'purchasing.imports.manage', 'purchasing.invoices.record', 'purchasing.payments.manage'];

describe('purchasing section', () => {
  const warning = jest.fn();
  let http: HttpTestingController;

  function setup(granted: string[], loaded = true) {
    warning.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'purchasing', children: PURCHASING_ROUTES }, { path: '', component: StubPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
        { provide: ToastService, useValue: { warning, toasts: () => [], dismiss: jest.fn() } },
        {
          provide: ContextStore,
          useValue: { can: (p: string) => granted.includes(p), context: signal(loaded ? { user: { name: 'Ana' } } : null), permissions: signal(new Set(granted)) },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  }

  const tabsText = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).querySelector('rs-sub-nav')?.textContent ?? '';

  it('has the six tabs of the design, in its order', () => {
    expect(PURCHASING_TABS.map((tab) => tab.label)).toEqual(['Proveedores', 'Órdenes de compra', 'Recepción', 'Importaciones', 'Facturas de compra', 'Cuentas por pagar']);
  });

  it('shows every tab to a user with every permission', async () => {
    setup(EVERYTHING);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/imports', PurchasingLayoutPage);
    h.detectChanges();
    for (const tab of PURCHASING_TABS) expect(tabsText(h)).toContain(tab.label);
  });

  it('shows a buyer only the tabs they hold the permission of', async () => {
    setup(BUYER);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/suppliers', PurchasingLayoutPage);
    h.detectChanges();
    http.match(() => true);
    expect(tabsText(h)).toContain('Proveedores');
    expect(tabsText(h)).toContain('Órdenes de compra');
    expect(tabsText(h)).not.toContain('Recepción');
    expect(tabsText(h)).not.toContain('Cuentas por pagar');
  });

  it('says so when the role holds no purchasing permission', async () => {
    setup(['sales.pos.use']);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/suppliers', PurchasingLayoutPage).catch(() => null);
    h.detectChanges();
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/');
  });

  it('keeps a tab without a story behind a placeholder', async () => {
    setup(EVERYTHING);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/receipts');
    h.detectChanges();
    expect((h.routeNativeElement as HTMLElement).textContent).toContain('Este módulo se construye');
  });

  describe('guards', () => {
    const run = (guard: ReturnType<typeof requiresPurchasingTab>) => TestBed.runInInjectionContext(() => guard({} as never, {} as never));

    it('lets the route through while the context is loading, and who holds the permission', () => {
      setup(['purchasing.orders.view'], false);
      expect(run(requiresPurchasingTab(PURCHASING_TABS[0]))).toBe(true);
      TestBed.resetTestingModule();
      setup(['purchasing.suppliers.view']);
      expect(run(requiresPurchasingTab(PURCHASING_TABS[0]))).toBe(true);
    });

    it('sends back home who lacks the permission of the tab, with the reason', () => {
      setup(['purchasing.orders.view']);
      const result = run(requiresPurchasingTab(PURCHASING_TABS[0]));
      expect(result).toBeInstanceOf(UrlTree);
      expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/');
      expect(warning).toHaveBeenCalled();
    });

    it('sends who may not create orders to the list, without saying yes to the form', () => {
      setup(['purchasing.orders.view']);
      const result = run(requiresPurchasingPermission('purchasing.orders.create', 'Sin permiso', '/purchasing/orders'));
      expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/purchasing/orders');
      expect(warning).toHaveBeenCalledWith('Sin permiso');
    });

    it('opens `/purchasing` on the first tab the user may see', () => {
      setup(['purchasing.orders.view']);
      expect(TestBed.runInInjectionContext(() => purchasingHomeRedirect({} as never))).toBe('/purchasing/orders');
      TestBed.resetTestingModule();
      setup(['sales.pos.use']);
      expect(TestBed.runInInjectionContext(() => purchasingHomeRedirect({} as never))).toBe('/');
    });
  });
});
