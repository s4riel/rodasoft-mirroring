import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SupplierListItem, SupplierListResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { SuppliersPage } from './suppliers.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<SupplierListItem> = {}): SupplierListItem => ({
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'VERIFIED',
  status: 'ACTIVE',
  purchasesCount: 4,
  balance: '2500.00',
  termLabel: '30 días',
  ...over,
});
const response = (items: SupplierListItem[], totals = { BOB: '6000.00', USD: '3100.00' }): SupplierListResponse => ({ items, total: items.length, page: 1, pageSize: 10, totals });

describe('SuppliersPage', () => {
  let http: HttpTestingController;

  async function open(url = '/suppliers', granted = ['purchasing.suppliers.view', 'purchasing.suppliers.manage', 'purchasing.orders.create']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'suppliers', component: SuppliersPage },
          { path: 'purchasing/suppliers/new', component: StubPage },
          { path: 'purchasing/suppliers/:id', component: StubPage },
          { path: 'purchasing/suppliers/:id/edit', component: StubPage },
          { path: 'purchasing/orders/new', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, SuppliersPage);
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: SupplierListResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent ?? '';
  afterEach(() => http.verify());

  it('shows a skeleton while loading, then code, supplier, origin and currency, purchases, balance and term', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 's2', code: 'PR-004', name: 'SKF Sweden', origin: 'FOREIGN', currency: 'USD', nit: null, nitStatus: 'NOT_APPLICABLE', balance: '3100.00', termLabel: '50 % anticipo' })]));
    expect(text(h)).toContain('PR-001');
    expect(text(h)).toContain('Distribuidora Andina');
    expect(text(h)).toContain('Nacional · Bs');
    expect(text(h)).toContain('Bs 2.500,00');
    expect(text(h)).toContain('30 días');
    expect(text(h)).toContain('Exterior · USD');
    expect(text(h)).toContain('USD 3.100,00');
    expect(text(h)).toContain('50 % anticipo');
    for (const header of ['Código', 'Proveedor', 'Origen y moneda', 'Compras', 'Saldo por pagar', 'Condición']) expect(text(h)).toContain(header);
  });

  it('adds each currency apart in the total row, never converted', async () => {
    const h = await open();
    flush(h, response([item()]));
    expect(text(h)).toContain('Bs 6.000,00 · USD 3.100,00');
    expect(text(h)).toContain('1 proveedor');
  });

  it('marks a supplier with an observed NIT under its name', async () => {
    const h = await open();
    flush(h, response([item({ nitStatus: 'OBSERVED' }), item({ id: 's2', code: 'PR-002', name: 'Otro' })]));
    const rows = Array.from((h.routeNativeElement as HTMLElement).querySelectorAll('tbody tr')) as HTMLElement[];
    expect(rows[0].textContent).toContain('NIT observado');
    expect(rows[1].textContent).not.toContain('NIT observado');
    // the mark is not in the term column
    expect(rows[0].querySelector('td:last-of-type')?.textContent).not.toContain('NIT observado');
  });

  it('builds the query from the URL filters', async () => {
    const h = await open('/suppliers?origin=FOREIGN&currency=USD&condition=ADVANCE&q=skf&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers');
    expect(request.request.params.get('origin')).toBe('FOREIGN');
    expect(request.request.params.get('currency')).toBe('USD');
    expect(request.request.params.get('condition')).toBe('ADVANCE');
    expect(request.request.params.get('q')).toBe('skf');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('drops a filter of the URL that is not a known value', async () => {
    const h = await open('/suppliers?origin=MARS&currency=EUR&condition=soon');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers');
    expect(request.request.params.has('origin')).toBe(false);
    expect(request.request.params.has('currency')).toBe(false);
    expect(request.request.params.has('condition')).toBe(false);
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('says there are no suppliers yet, and differently when the filters leave none', async () => {
    const first = await open();
    flush(first, response([]));
    expect(text(first)).toContain('Aún no hay proveedores');
    TestBed.resetTestingModule();
    const filtered = await open('/suppliers?origin=FOREIGN');
    flush(filtered, response([]));
    expect(text(filtered)).toContain('No encontramos proveedores');
    expect(text(filtered)).toContain('Limpiar filtros');
  });

  it('shows the error state with a retry, and the no-permission state on a 403', async () => {
    const failed = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ code: 'X', message: 'boom' }, { status: 500, statusText: 'Error' });
    failed.detectChanges();
    expect(text(failed)).toContain('No pudimos cargar los proveedores');
    expect(text(failed)).toContain('Reintentar');
    TestBed.resetTestingModule();
    const denied = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    denied.detectChanges();
    expect(text(denied)).toContain('No tienes permiso para ver los proveedores');
  });

  it('offers "Nuevo proveedor" only to who manages suppliers', async () => {
    const without = await open('/suppliers', ['purchasing.suppliers.view']);
    flush(without, response([item()]));
    expect(text(without)).not.toContain('Nuevo proveedor');
    expect(text(without)).toContain('Exportar');
    TestBed.resetTestingModule();
    const manager = await open();
    flush(manager, response([item()]));
    expect(text(manager)).toContain('Nuevo proveedor');
  });

  it('exports the filtered rows as a file', async () => {
    const h = await open('/suppliers?origin=DOMESTIC');
    flush(h, response([item()]));
    const create = jest.fn(() => 'blob:x');
    URL.createObjectURL = create;
    URL.revokeObjectURL = jest.fn();
    ((h.routeNativeElement as HTMLElement).querySelector('[data-testid="suppliers-export"]') as HTMLButtonElement).click();
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers/export');
    expect(request.request.params.get('origin')).toBe('DOMESTIC');
    expect(request.request.params.has('page')).toBe(false);
    request.flush(new Blob(['x']));
    expect(create).toHaveBeenCalled();
  });
});
