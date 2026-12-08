import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseOrderListItem, PurchaseOrderListResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { PurchaseOrdersPage } from './orders.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<PurchaseOrderListItem> = {}): PurchaseOrderListItem => ({
  id: 'o1',
  number: 'OC-0034',
  supplierId: 's1',
  supplierName: 'Distribuidora Andina',
  currency: 'BOB',
  createdAt: '2026-11-14T15:00:00.000Z',
  itemsCount: 12,
  total: '2500.00',
  status: 'PENDING_APPROVAL',
  ...over,
});
const response = (items: PurchaseOrderListItem[], over: Partial<PurchaseOrderListResponse> = {}): PurchaseOrderListResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  totals: { BOB: '2500.00', USD: '3100.00' },
  empty: false,
  ...over,
});

describe('PurchaseOrdersPage', () => {
  let http: HttpTestingController;

  async function open(url = '/orders', granted = ['purchasing.orders.view', 'purchasing.orders.create', 'purchasing.suppliers.view']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'orders', component: PurchaseOrdersPage },
          { path: 'purchasing/orders/new', component: StubPage },
          { path: 'purchasing/orders/:id', component: StubPage },
          { path: 'purchasing/orders/:id/edit', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PurchaseOrdersPage);
    // the supplier filter
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [{ id: 's1', code: 'PR-001', name: 'Distribuidora Andina' }], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: PurchaseOrderListResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/orders').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent ?? '';
  afterEach(() => http.verify());

  it('shows a skeleton while loading, then number, supplier, date, items, total and status', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 'o2', number: 'OC-0032', supplierName: 'SKF Sweden', currency: 'USD', total: '3100.00', status: 'SENT' })]));
    expect(text(h)).toContain('OC-0034');
    expect(text(h)).toContain('Distribuidora Andina');
    expect(text(h)).toContain('14/11/2026');
    expect(text(h)).toContain('Bs 2.500,00');
    expect(text(h)).toContain('USD 3.100,00');
    expect(text(h)).toContain('Por aprobar');
    expect(text(h)).toContain('Enviada al proveedor');
    for (const header of ['N.º', 'Proveedor', 'Fecha', 'Ítems', 'Total', 'Estado']) expect(text(h)).toContain(header);
  });

  it('adds each currency apart in the total row', async () => {
    const h = await open();
    flush(h, response([item()]));
    expect(text(h)).toContain('Bs 2.500,00 · USD 3.100,00');
    expect(text(h)).toContain('1 orden');
  });

  it('builds the query from the URL: search, supplier, currency, status and page', async () => {
    const h = await open('/orders?q=skf&supplierId=0190f2c3-7a1b-7c3d-8e4f-123456789abc&currency=USD&status=SENT&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/orders');
    expect(request.request.params.get('q')).toBe('skf');
    expect(request.request.params.get('supplierId')).toBe('0190f2c3-7a1b-7c3d-8e4f-123456789abc');
    expect(request.request.params.get('currency')).toBe('USD');
    expect(request.request.params.get('status')).toBe('SENT');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('drops a filter of the URL that is not valid', async () => {
    const h = await open('/orders?supplierId=not-an-id&currency=EUR&status=WHATEVER');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/orders');
    expect(request.request.params.has('supplierId')).toBe(false);
    expect(request.request.params.has('currency')).toBe(false);
    expect(request.request.params.has('status')).toBe(false);
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('shows "Aún no hay órdenes de compra" with the button to create one when the company has none', async () => {
    const h = await open();
    flush(h, response([], { empty: true, totals: { BOB: '0.00', USD: '0.00' } }));
    expect(text(h)).toContain('Aún no hay órdenes de compra');
    const button = (h.routeNativeElement as HTMLElement).querySelector('[data-testid="orders-empty-new"]') as HTMLButtonElement;
    expect(button.textContent).toContain('Nueva orden de compra');
    button.click();
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/new');
  });

  it('says "no results", not "no orders yet", when the filters leave none', async () => {
    const h = await open('/orders?status=SENT');
    flush(h, response([], { empty: false, totals: { BOB: '0.00', USD: '0.00' } }));
    expect(text(h)).toContain('No encontramos órdenes');
    expect(text(h)).not.toContain('Aún no hay órdenes de compra');
    expect(text(h)).toContain('Limpiar filtros');
  });

  it('hides "Nueva orden de compra" from who may only read orders', async () => {
    const h = await open('/orders', ['purchasing.orders.view']);
    flush(h, response([item()]));
    expect(text(h)).not.toContain('Nueva orden de compra');
  });

  it('offers to edit only a draft, to who creates orders', async () => {
    const h = await open();
    flush(h, response([item({ status: 'DRAFT' }), item({ id: 'o2', number: 'OC-0033', status: 'SENT' })]));
    const root = h.routeNativeElement as HTMLElement;
    (root.querySelectorAll('rs-row-action button')[0] as HTMLButtonElement).click();
    h.detectChanges();
    expect(root.textContent).toContain('Editar borrador');
    expect(root.textContent).toContain('Ver orden');
  });

  it('shows the error state with a retry, and the no-permission state on a 403', async () => {
    const failed = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/orders').flush({ code: 'X', message: 'boom' }, { status: 500, statusText: 'Error' });
    failed.detectChanges();
    expect(text(failed)).toContain('No pudimos cargar las órdenes de compra');
    expect(text(failed)).toContain('Reintentar');
    TestBed.resetTestingModule();
    const denied = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/orders').flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    denied.detectChanges();
    expect(text(denied)).toContain('No tienes permiso para ver las órdenes de compra');
  });
});
