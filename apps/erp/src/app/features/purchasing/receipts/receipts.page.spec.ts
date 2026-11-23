import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { GoodsReceiptListItem, GoodsReceiptListResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { ReceiptsPage } from './receipts.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<GoodsReceiptListItem> = {}): GoodsReceiptListItem => ({
  id: 'r1',
  number: 'RC-0012',
  supplierId: 's1',
  supplierName: 'Distribuidora Andina',
  orderId: 'o1',
  orderNumber: 'OC-0034',
  date: '2026-11-14T15:00:00.000Z',
  itemsCount: 12,
  currency: 'BOB',
  value: '2500.00',
  status: 'CONFIRMED',
  ...over,
});
const response = (items: GoodsReceiptListItem[], over: Partial<GoodsReceiptListResponse> = {}): GoodsReceiptListResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  totals: { BOB: '2500.00', USD: '3100.00' },
  empty: false,
  ...over,
});

describe('ReceiptsPage', () => {
  let http: HttpTestingController;

  async function open(url = '/receipts', granted = ['purchasing.receipts.view', 'purchasing.receipts.record', 'purchasing.suppliers.view', 'purchasing.orders.view']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'receipts', component: ReceiptsPage },
          { path: 'purchasing/receipts/new', component: StubPage },
          { path: 'purchasing/receipts/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ReceiptsPage);
    // the supplier and branch filters
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [{ id: 's1', code: 'PR-001', name: 'Distribuidora Andina' }], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    http.expectOne('/api/v1/purchasing/orders/context').flush({ usdExchangeRate: '6.9600', approvalThreshold: null, branches: [{ id: 'b1', name: 'Huayna Kapac', warehouseId: 'w1', warehouseName: 'Principal' }] });
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: GoodsReceiptListResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/receipts').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent ?? '';
  afterEach(() => http.verify());

  it('shows the number, supplier with its order, date, items, value and status', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 'r2', number: 'RC-0013', status: 'PARTIAL', currency: 'USD', value: '3100.00' })]));
    expect(text(h)).toContain('RC-0012');
    expect(text(h)).toContain('Distribuidora Andina · OC-0034');
    expect(text(h)).toContain('14/11/2026');
    expect(text(h)).toContain('Bs 2.500,00');
    expect(text(h)).toContain('Confirmada');
    expect(text(h)).toContain('Parcial');
    for (const header of ['N.º', 'Proveedor · Orden', 'Fecha', 'Ítems', 'Valor', 'Estado']) expect(text(h)).toContain(header);
  });

  it('adds each currency apart in the total row', async () => {
    const h = await open();
    flush(h, response([item()]));
    expect(text(h)).toContain('Bs 2.500,00 · USD 3.100,00');
    expect(text(h)).toContain('1 recepción');
  });

  it('builds the query from the URL and drops a filter that is not valid', async () => {
    const h = await open('/receipts?q=andina&supplierId=0190f2c3-7a1b-7c3d-8e4f-123456789abc&branchId=nope&status=PARTIAL&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/receipts');
    expect(request.request.params.get('q')).toBe('andina');
    expect(request.request.params.get('supplierId')).toBe('0190f2c3-7a1b-7c3d-8e4f-123456789abc');
    expect(request.request.params.has('branchId')).toBe(false);
    expect(request.request.params.get('status')).toBe('PARTIAL');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('shows the first-use empty state when the company has no receipt, and "no results" when a filter matches none', async () => {
    const h = await open();
    flush(h, response([], { empty: true }));
    expect(text(h)).toContain('Aún no hay recepciones');
    expect(h.routeNativeElement?.querySelector('[data-testid="receipts-empty-new"]')).not.toBeNull();
    TestBed.resetTestingModule();
    const h2 = await open('/receipts?q=zzz');
    flush(h2, response([], { empty: false }));
    expect(text(h2)).toContain('No encontramos recepciones');
  });

  it('shows the no-permission state and the error with a retry', async () => {
    const h = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/receipts').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h.detectChanges();
    expect(text(h)).toContain('No tienes permiso para ver las recepciones');
    TestBed.resetTestingModule();
    const h2 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/receipts').flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Error' });
    h2.detectChanges();
    expect(text(h2)).toContain('No pudimos cargar las recepciones');
    expect(text(h2)).toContain('Reintentar');
  });

  it('offers "Nueva recepción" only to who may record receipts, and it opens the order picker', async () => {
    const h = await open();
    flush(h, response([item()]));
    expect(h.routeNativeElement?.querySelector('[data-testid="receipts-new"]')).not.toBeNull();
    (h.routeNativeElement?.querySelector('[data-testid="receipts-new"]') as HTMLButtonElement).click();
    h.detectChanges();
    http.expectOne('/api/v1/purchasing/receipts/receivable-orders').flush({
      items: [{ id: 'o1', number: 'OC-0034', supplierName: 'Distribuidora Andina', branchName: 'Huayna Kapac', currency: 'BOB', expectedAt: '2026-12-10', status: 'SENT', pendingPieces: 12 }],
    });
    await h.fixture.whenStable();
    h.detectChanges();
    const router = TestBed.inject(Router);
    (document.querySelector('[data-testid="picker-order-OC-0034"]') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/receipts/new?orderId=o1');
    TestBed.resetTestingModule();
    const view = await open('/receipts', ['purchasing.receipts.view']);
    flush(view, response([item()]));
    expect(view.routeNativeElement?.querySelector('[data-testid="receipts-new"]')).toBeNull();
  });
});
