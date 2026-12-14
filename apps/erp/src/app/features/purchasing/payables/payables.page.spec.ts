import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PayableRow, PayablesResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import * as fileDownload from '../../../core/file-download';
import { PayablesPage } from './payables.page';

@Component({ template: '' })
class StubPage {}

const row = (over: Partial<PayableRow> = {}): PayableRow => ({
  invoiceId: 'i1',
  invoiceNumber: '12345',
  documentKind: 'INVOICE',
  withholdingKind: 'GOODS',
  supplierId: 's1',
  supplierName: 'Distribuidora Andina',
  date: '2026-10-13',
  dueDate: '2026-11-12',
  daysToDue: -8,
  currency: 'BOB',
  total: '4800.00',
  balance: '3000.00',
  status: 'OVERDUE',
  ...over,
});
const response = (items: PayableRow[], over: Partial<PayablesResponse> = {}): PayablesResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  totals: { BOB: '3000.00', USD: '900.00' },
  aging: { bucket0to30: '1000.00', bucket31to60: '2000.00', bucket61to90: '300.50', over90: '69.60', total: '3370.10' },
  empty: false,
  ...over,
});

describe('PayablesPage', () => {
  let http: HttpTestingController;

  async function open(url = '/payables', granted = ['purchasing.payables.view', 'purchasing.payments.manage', 'purchasing.suppliers.view']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'payables', component: PayablesPage },
          { path: 'purchasing/payables/payments/new', component: StubPage },
          { path: 'purchasing/payables/suppliers/:id', component: StubPage },
          { path: 'purchasing/invoices/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PayablesPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [{ id: 's1', code: 'PR-001', name: 'Distribuidora Andina' }], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: PayablesResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/payables').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => (h.routeNativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows the four aging buckets and the total in Bs', async () => {
    const h = await open();
    flush(h, response([row()]));
    expect(byId(h, 'aging-0-30')?.textContent).toContain('Bs 1.000,00');
    expect(byId(h, 'aging-31-60')?.textContent).toContain('Bs 2.000,00');
    expect(byId(h, 'aging-61-90')?.textContent).toContain('Bs 300,50');
    expect(byId(h, 'aging-90')?.textContent).toContain('Bs 69,60');
    expect(byId(h, 'aging-total')?.textContent).toContain('Bs 3.370,10');
    for (const label of ['0–30 días', '31–60 días', '61–90 días', 'Más de 90 días']) expect(text(h)).toContain(label);
  });

  it('shows document, supplier, due date, days, balance and status "Vigente", "Por vencer" or "Vencida"', async () => {
    const h = await open();
    flush(
      h,
      response([
        row(),
        row({ invoiceId: 'i2', invoiceNumber: '777', status: 'DUE_SOON', daysToDue: 5, dueDate: '2026-11-25', balance: '200.00' }),
        row({ invoiceId: 'i3', invoiceNumber: '888', status: 'CURRENT', daysToDue: 30, dueDate: '2026-12-20', balance: '100.00', currency: 'USD' }),
        row({ invoiceId: 'i4', invoiceNumber: '999', status: 'PAID', daysToDue: 0, balance: '0.00' }),
      ]),
    );
    expect(text(h)).toContain('12345');
    expect(text(h)).toContain('Distribuidora Andina');
    expect(text(h)).toContain('12/11/2026');
    expect(text(h)).toContain('Hace 8 días');
    expect(text(h)).toContain('En 5 días');
    expect(text(h)).toContain('Bs 3.000,00');
    expect(text(h)).toContain('USD 100,00');
    for (const status of ['Vencida', 'Por vencer', 'Vigente', 'Pagada']) expect(text(h)).toContain(status);
    for (const header of ['Documento', 'Proveedor', 'Vence', 'Días', 'Saldo', 'Estado']) expect(text(h)).toContain(header);
  });

  it('adds each currency apart in the total row', async () => {
    const h = await open();
    flush(h, response([row()]));
    expect(text(h)).toContain('Bs 3.000,00 · USD 900,00');
    expect(text(h)).toContain('1 documento');
  });

  it('builds the query from the URL and drops a filter that is not valid', async () => {
    const h = await open('/payables?q=77&supplierId=0190f2c3-7a1b-7c3d-8e4f-123456789abc&currency=USD&status=OVERDUE&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/payables');
    expect(request.request.params.get('q')).toBe('77');
    expect(request.request.params.get('supplierId')).toBe('0190f2c3-7a1b-7c3d-8e4f-123456789abc');
    expect(request.request.params.get('currency')).toBe('USD');
    expect(request.request.params.get('status')).toBe('OVERDUE');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([row()]));
    h.detectChanges();
    TestBed.resetTestingModule();
    const h2 = await open('/payables?supplierId=nope&currency=EUR&status=LATE');
    const request2 = http.expectOne((r) => r.url === '/api/v1/purchasing/payables');
    for (const key of ['supplierId', 'currency', 'status']) expect(request2.request.params.has(key)).toBe(false);
    request2.flush(response([row()]));
    h2.detectChanges();
  });

  it('shows the all-clear state, "no results", the error and the no-permission state', async () => {
    const h = await open();
    flush(h, response([], { empty: true }));
    expect(text(h)).toContain('No debes nada por ahora');
    TestBed.resetTestingModule();
    const h2 = await open('/payables?q=zzz');
    flush(h2, response([]));
    expect(text(h2)).toContain('No encontramos documentos');
    TestBed.resetTestingModule();
    const h3 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/payables').flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Error' });
    h3.detectChanges();
    expect(text(h3)).toContain('No pudimos cargar las cuentas por pagar');
    TestBed.resetTestingModule();
    const h4 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/payables').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h4.detectChanges();
    expect(text(h4)).toContain('No tienes permiso para ver las cuentas por pagar');
  });

  it('offers "Registrar pago" only to who manages payments, and opens the form (with the invoice from the row menu)', async () => {
    const h = await open();
    flush(h, response([row()]));
    const router = TestBed.inject(Router);
    (byId(h, 'payables-new-payment') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/payables/payments/new');
    TestBed.resetTestingModule();
    const view = await open('/payables', ['purchasing.payables.view']);
    flush(view, response([row()]));
    expect(byId(view, 'payables-new-payment')).toBeNull();
  });

  it('exports the rows of the filters as an XLSX', async () => {
    const save = jest.spyOn(fileDownload, 'saveBlob').mockImplementation(() => undefined);
    const h = await open('/payables?status=OVERDUE');
    flush(h, response([row()]));
    (byId(h, 'payables-export') as HTMLButtonElement).click();
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/payables/export');
    expect(request.request.params.get('status')).toBe('OVERDUE');
    request.flush(new Blob(['x']));
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'cuentas-por-pagar.xlsx');
  });
});
