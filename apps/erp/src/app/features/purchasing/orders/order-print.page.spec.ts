import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
import { orderDocument } from '../purchasing-format';
import { PurchaseOrderPrintPage } from './order-print.page';

const order: PurchaseOrderDetail = {
  id: 'o1',
  number: 'OC-0034',
  status: 'APPROVED',
  supplier: { id: 's1', code: 'PR-004', name: 'SKF Sweden', origin: 'FOREIGN', nit: null },
  branch: { id: 'b1', name: 'Huayna Kapac' },
  warehouse: { id: 'w1', name: 'Principal' },
  currency: 'USD',
  exchangeRate: '6.9600',
  paymentTermDays: 0,
  advancePercent: '50.00',
  termLabel: '50 % anticipo',
  expectedAt: '2026-12-10',
  notes: 'Entrega en puerta 2',
  total: '1000.00',
  totalInBob: '6960.00',
  createdAt: '2026-11-14T15:00:00.000Z',
  createdBy: 'Ana',
  updatedAt: '2026-11-14T15:00:00.000Z',
  lines: [{ id: 'l1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', quantity: 10, unitCost: '100.0000', subtotal: '1000.00', stock: 4, stockFlag: 'NORMAL' }],
  timeline: [],
  approval: null,
  autoApproved: false,
  canEdit: false,
  canSubmit: false,
  canCancel: true,
  sendVia: null,
  sentToEmail: null,
  supplierEmail: null,
  canDecide: false,
  canSend: false,
};

describe('orderDocument', () => {
  it('draws the order for paper: supplier, number, delivery, term, rate, lines and total in its own currency', () => {
    const document = orderDocument(order);
    expect(document.headerLines).toEqual(['PR-004 · SKF Sweden', 'Sin NIT (exterior)']);
    expect(document.metaRows).toEqual(
      expect.arrayContaining([
        { label: 'Orden de compra', value: 'OC-0034' },
        { label: 'Entrega estimada', value: '10/12/2026' },
        { label: 'Recibe', value: 'Huayna Kapac · Principal' },
        { label: 'Condición de pago', value: '50 % anticipo' },
        { label: 'Tipo de cambio', value: 'Bs 6,9600 por USD' },
      ]),
    );
    expect(document.items).toEqual([{ description: '6205-2RS · Rodamiento 6205', detail: '10 × USD 100,00', total: 'USD 1.000,00' }]);
    expect(document.totalRows).toEqual([{ label: 'Total', value: 'USD 1.000,00', strong: true }]);
    expect(document.footerLines).toEqual(['Entrega en puerta 2', 'Importes en dólares (USD).']);
  });

  it('says there is no rate for an order in bolivianos', () => {
    const document = orderDocument({ ...order, currency: 'BOB', exchangeRate: '1.0000', notes: null });
    expect(document.metaRows).toEqual(expect.arrayContaining([{ label: 'Tipo de cambio', value: 'No aplica en bolivianos' }]));
    expect(document.footerLines).toEqual(['Importes en bolivianos (Bs).']);
  });
});

describe('PurchaseOrderPrintPage', () => {
  let http: HttpTestingController;

  async function open(respond: (request: ReturnType<HttpTestingController['expectOne']>) => void) {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'purchasing/orders/:id/print', component: PurchaseOrderPrintPage }]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/orders/o1/print', PurchaseOrderPrintPage);
    respond(http.expectOne('/api/v1/purchasing/orders/o1'));
    harness.detectChanges();
    return harness;
  }
  afterEach(() => http.verify());

  it('draws the order as a receipt on letter paper and opens the print dialog', async () => {
    jest.useFakeTimers();
    const h = await open((request) => request.flush(order));
    const print = jest.spyOn(document.defaultView as Window, 'print').mockImplementation(() => undefined);
    jest.runAllTimers();
    expect(print).toHaveBeenCalled();
    const text = (h.routeNativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Orden de compra');
    expect(text).toContain('OC-0034');
    expect(text).toContain('USD 1.000,00');
    print.mockRestore();
    jest.useRealTimers();
  });

  it('says so when the order cannot be shown', async () => {
    const denied = await open((request) => request.flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' }));
    expect((denied.routeNativeElement as HTMLElement).textContent).toContain('No tienes permiso para ver esta orden');
  });
});
