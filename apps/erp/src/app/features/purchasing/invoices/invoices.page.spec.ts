import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseInvoiceListItem, PurchaseInvoiceListResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import * as fileDownload from '../../../core/file-download';
import { PurchaseInvoicesPage } from './invoices.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<PurchaseInvoiceListItem> = {}): PurchaseInvoiceListItem => ({
  id: 'i1',
  invoiceNumber: '12345',
  documentKind: 'INVOICE',
  supplierId: 's1',
  supplierName: 'Distribuidora Andina',
  date: '2026-10-13',
  currency: 'BOB',
  total: '4800.00',
  vatCredit: '624.00',
  withVatCredit: true,
  status: 'REGISTERED',
  ...over,
});
const response = (items: PurchaseInvoiceListItem[], over: Partial<PurchaseInvoiceListResponse> = {}): PurchaseInvoiceListResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  totals: { BOB: '4800.00', USD: '900.00' },
  observedCount: 0,
  empty: false,
  ...over,
});

describe('PurchaseInvoicesPage', () => {
  let http: HttpTestingController;

  async function open(url = '/invoices', granted = ['purchasing.invoices.view', 'purchasing.invoices.record', 'purchasing.suppliers.view']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'invoices', component: PurchaseInvoicesPage },
          { path: 'purchasing/invoices/new', component: StubPage },
          { path: 'purchasing/invoices/:id', component: StubPage },
          { path: 'purchasing/invoices/:id/edit', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PurchaseInvoicesPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [{ id: 's1', code: 'PR-001', name: 'Distribuidora Andina' }], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: PurchaseInvoiceListResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/invoices').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
  afterEach(() => http.verify());

  it('shows number, supplier, date, total, credit and status', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 'i2', invoiceNumber: '777', status: 'OBSERVED', total: '900.00', vatCredit: '0.00', currency: 'USD' }), item({ id: 'i3', invoiceNumber: '9', withVatCredit: false, vatCredit: '0.00' })]));
    expect(text(h)).toContain('12345');
    expect(text(h)).toContain('Distribuidora Andina');
    expect(text(h)).toContain('13/10/2026');
    expect(text(h)).toContain('Bs 4.800,00');
    expect(text(h)).toContain('Bs 624,00');
    expect(text(h)).toContain('Sin crédito');
    expect(text(h)).toContain('Registrada');
    expect(text(h)).toContain('Observada');
    for (const header of ['N.º', 'Proveedor', 'Fecha', 'Total', 'Crédito fiscal', 'Estado']) expect(text(h)).toContain(header);
  });

  it('adds each currency apart in the total row and says how many are observed', async () => {
    const h = await open();
    flush(h, response([item(), item({ id: 'i2', status: 'OBSERVED' })], { observedCount: 1 }));
    expect(text(h)).toContain('Bs 4.800,00 · USD 900,00');
    expect(text(h)).toContain('2 facturas · 1 observada');
  });

  it('builds the query from the URL and drops a filter that is not valid', async () => {
    const h = await open('/invoices?q=77&supplierId=0190f2c3-7a1b-7c3d-8e4f-123456789abc&period=2026-10&status=OBSERVED&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/invoices');
    expect(request.request.params.get('q')).toBe('77');
    expect(request.request.params.get('supplierId')).toBe('0190f2c3-7a1b-7c3d-8e4f-123456789abc');
    expect(request.request.params.get('period')).toBe('2026-10');
    expect(request.request.params.get('status')).toBe('OBSERVED');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
    TestBed.resetTestingModule();
    const h2 = await open('/invoices?supplierId=nope&period=2026-13&status=WHATEVER');
    const request2 = http.expectOne((r) => r.url === '/api/v1/purchasing/invoices');
    for (const key of ['supplierId', 'period', 'status']) expect(request2.request.params.has(key)).toBe(false);
    request2.flush(response([item()]));
    h2.detectChanges();
  });

  it('shows the first-use empty state, the "no results" state, the error and the no-permission state', async () => {
    const h = await open();
    flush(h, response([], { empty: true }));
    expect(text(h)).toContain('Aún no hay facturas de compra');
    expect(h.routeNativeElement?.querySelector('[data-testid="invoices-empty-new"]')).not.toBeNull();
    TestBed.resetTestingModule();
    const h2 = await open('/invoices?q=zzz');
    flush(h2, response([]));
    expect(text(h2)).toContain('No encontramos facturas');
    TestBed.resetTestingModule();
    const h3 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/invoices').flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Error' });
    h3.detectChanges();
    expect(text(h3)).toContain('No pudimos cargar las facturas de compra');
    TestBed.resetTestingModule();
    const h4 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/invoices').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h4.detectChanges();
    expect(text(h4)).toContain('No tienes permiso para ver las facturas de compra');
  });

  it('offers "Registrar factura" only to who may record invoices and opens the form', async () => {
    const h = await open();
    flush(h, response([item()]));
    const router = TestBed.inject(Router);
    (h.routeNativeElement?.querySelector('[data-testid="invoices-new"]') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/invoices/new');
    TestBed.resetTestingModule();
    const view = await open('/invoices', ['purchasing.invoices.view']);
    flush(view, response([item()]));
    expect(view.routeNativeElement?.querySelector('[data-testid="invoices-new"]')).toBeNull();
  });

  it('exports the rows of the filters as an XLSX', async () => {
    const save = jest.spyOn(fileDownload, 'saveBlob').mockImplementation(() => undefined);
    const h = await open('/invoices?status=OBSERVED');
    flush(h, response([item()]));
    (h.routeNativeElement?.querySelector('[data-testid="invoices-export"]') as HTMLButtonElement).click();
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/invoices/export');
    expect(request.request.params.get('status')).toBe('OBSERVED');
    expect(request.request.params.has('page')).toBe(false);
    request.flush(new Blob(['x']));
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'facturas-de-compra.xlsx');
  });
});
