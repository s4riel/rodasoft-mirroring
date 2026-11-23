import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { GoodsReceiptDetail, GoodsReceiptFormContext } from '@rodasoft/domain';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ReceiptFormPage } from './receipt-form.page';

@Component({ template: '' })
class StubPage {}

const context = (over: Partial<GoodsReceiptFormContext> = {}): GoodsReceiptFormContext => ({
  order: {
    id: 'o1',
    number: 'OC-0032',
    status: 'SENT',
    supplier: { id: 's1', name: 'SKF Sweden' },
    branch: { id: 'b1', name: 'Huayna Kapac' },
    warehouse: { id: 'w1', name: 'Principal' },
    currency: 'USD',
    exchangeRate: '6.9600',
    expectedAt: '2026-12-10',
  },
  lines: [
    { orderItemId: 'i1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', ordered: 12, receivedBefore: 0, pending: 12, unitCost: '250.0000' },
    { orderItemId: 'i2', productId: 'p2', sku: 'RL-2', code: '6204-2RS', name: 'Rodamiento 6204', ordered: 6, receivedBefore: 0, pending: 6, unitCost: '200.0000' },
    { orderItemId: 'i3', productId: 'p3', sku: 'RL-3', code: '6203-2RS', name: 'Rodamiento 6203', ordered: 4, receivedBefore: 0, pending: 4, unitCost: '100.0000' },
  ],
  ...over,
});

describe('ReceiptFormPage', () => {
  let http: HttpTestingController;
  let success: jest.SpyInstance;

  async function open(body: GoodsReceiptFormContext | { failure: { status: number; code: string } } | null, url = '/purchasing/receipts/new?orderId=o1') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/receipts/new', component: ReceiptFormPage },
          { path: 'purchasing/receipts/:id', component: StubPage },
          { path: 'purchasing/receipts', component: StubPage },
          { path: 'purchasing/orders/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(['purchasing.receipts.record'])) },
      ],
    });
    success = jest.spyOn(TestBed.inject(ToastService), 'success');
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ReceiptFormPage);
    if (body) {
      const request = http.expectOne((r) => r.url === '/api/v1/purchasing/receipts/new');
      expect(request.request.params.get('orderId')).toBe('o1');
      if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
      else request.flush(body);
    }
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (h: RouterTestingHarness, itemId: string, value: string) => {
    const input = byId(h, `received-${itemId}`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('starts with every line fully received: "Todo coincide con la orden", differences 0 and the destination of the order', async () => {
    const h = await open(context());
    expect(byId(h, 'receipt-matches')).not.toBeNull();
    expect(text(h)).toContain('Todo coincide con la orden');
    expect((byId(h, 'received-i1') as HTMLInputElement).value).toBe('12');
    expect(byId(h, 'receipt-destination')?.textContent).toContain('Huayna Kapac · Principal');
    // 12 × 250 + 6 × 200 + 4 × 100 = 4.600
    expect(byId(h, 'receipt-total')?.textContent).toContain('USD 4.600,00');
    for (const header of ['Código', 'Producto', 'Ordenado', 'Recibido', 'Diferencia']) expect(text(h)).toContain(header);
  });

  it('updates the difference live and refuses the receipt while a piece is missing', async () => {
    const h = await open(context());
    type(h, 'i2', '5');
    type(h, 'i3', '3');
    expect(byId(h, 'receipt-matches')).toBeNull();
    expect(byId(h, 'receipt-partial-refused')).not.toBeNull();
    expect(text(h)).toContain('−1');
    // 12 × 250 + 5 × 200 + 3 × 100
    expect(byId(h, 'receipt-total')?.textContent).toContain('USD 4.300,00');
    type(h, 'i2', '6');
    type(h, 'i3', '4');
    expect(byId(h, 'receipt-matches')).not.toBeNull();
    expect(byId(h, 'receipt-partial-refused')).toBeNull();
  });

  it('refuses excess and nothing received, and keeps "Confirmar" disabled', async () => {
    const h = await open(context());
    type(h, 'i1', '13');
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect(text(h)).toContain('sin pasar de lo pendiente');
    type(h, 'i1', '0');
    type(h, 'i2', '0');
    type(h, 'i3', '0');
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(true);
    // one piece is a shortfall, which is refused as well
    type(h, 'i3', '1');
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(true);
    type(h, 'i1', '12');
    type(h, 'i2', '6');
    type(h, 'i3', '4');
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not let a receipt confirm a shortfall: there are no partial receipts', async () => {
    const h = await open(context());
    type(h, 'i1', '10');
    expect(byId(h, 'receipt-partial-refused')).not.toBeNull();
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(true);
    type(h, 'i1', '12');
    expect(byId(h, 'receipt-partial-refused')).toBeNull();
    expect((byId(h, 'receipt-confirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('confirms with the pieces of every line and goes to the receipt', async () => {
    const h = await open(context());
    (el(h).querySelector('#receipt-notes') as HTMLTextAreaElement).value = ' Caja dañada ';
    (el(h).querySelector('#receipt-notes') as HTMLTextAreaElement).dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
    (byId(h, 'receipt-confirm') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/receipts');
    expect(request.request.body).toEqual({
      purchaseOrderId: 'o1',
      notes: 'Caja dañada',
      lines: [
        { orderItemId: 'i1', received: 12 },
        { orderItemId: 'i2', received: 6 },
        { orderItemId: 'i3', received: 4 },
      ],
    });
    request.flush({ id: 'r1', number: 'RC-0013' } as GoodsReceiptDetail);
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/receipts/r1');
    expect(success).toHaveBeenCalledWith('Recepción RC-0013 confirmada');
  });

  it('shows the error of the server and stays on the form', async () => {
    const h = await open(context());
    (byId(h, 'receipt-confirm') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/receipts').flush({ code: 'GOODS_RECEIPT_EXCESS', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(byId(h, 'receipt-error')?.textContent).toContain('más piezas de las que quedaban pendientes');
    expect(TestBed.inject(Router).url).toBe('/purchasing/receipts/new?orderId=o1');
  });

  it('says why when the order cannot receive, when the user has no permission, and when there is no order in the URL', async () => {
    const refused = await open({ failure: { status: 409, code: 'GOODS_RECEIPT_ORDER_NOT_RECEIVABLE' } });
    expect(byId(refused, 'receipt-load-error')?.textContent).toContain('todavía no se envió al proveedor');
    TestBed.resetTestingModule();
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para registrar recepciones');
    TestBed.resetTestingModule();
    const none = await open(null, '/purchasing/receipts/new');
    expect(byId(none, 'receipt-load-error')?.textContent).toContain('Elige la orden');
  });
});
