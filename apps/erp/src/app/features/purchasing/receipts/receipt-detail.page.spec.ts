import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { GoodsReceiptDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { ReceiptDetailPage } from './receipt-detail.page';

@Component({ template: '' })
class StubPage {}

const receipt = (over: Partial<GoodsReceiptDetail> = {}): GoodsReceiptDetail => ({
  id: 'r1',
  number: 'RC-0012',
  status: 'CONFIRMED',
  order: { id: 'o1', number: 'OC-0034', status: 'RECEIVED' },
  supplier: { id: 's1', name: 'Distribuidora Andina' },
  branch: { id: 'b1', name: 'Huayna Kapac' },
  warehouse: { id: 'w1', name: 'Principal' },
  importFile: null,
  currency: 'BOB',
  exchangeRate: '1.0000',
  total: '3500.00',
  notes: 'Entrega en puerta 2',
  confirmedAt: '2026-11-14T15:00:00.000Z',
  confirmedBy: 'Ana Rojas',
  lines: [
    { id: 'l1', orderItemId: 'i1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', pending: 10, received: 10, difference: 0, unitCost: '250.0000', subtotal: '2500.00' },
    { id: 'l2', orderItemId: 'i2', productId: 'p2', sku: 'RL-2', code: '6204-2RS', name: 'Rodamiento 6204', pending: 5, received: 5, difference: 0, unitCost: '200.0000', subtotal: '1000.00' },
  ],
  shortfallPieces: 0,
  adjustment: null,
  ...over,
});

describe('ReceiptDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: GoodsReceiptDetail | { failure: { status: number; code: string } }, granted = ['purchasing.receipts.view', 'purchasing.invoices.record']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/receipts/:id', component: ReceiptDetailPage },
          { path: 'inventory/kardex', component: StubPage },
          { path: 'purchasing/invoices/new', component: StubPage },
          { path: 'purchasing/orders/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/receipts/r1', ReceiptDetailPage);
    const request = http.expectOne('/api/v1/purchasing/receipts/r1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows the lines, the totals and "Todo coincide con la orden" when nothing is missing', async () => {
    const h = await open(receipt());
    expect(text(h)).toContain('Recepción RC-0012');
    expect(text(h)).toContain('Todo coincide con la orden');
    expect(text(h)).toContain('Bs 3.500,00');
    expect(text(h)).toContain('15 piezas');
    expect(text(h)).toContain('Huayna Kapac');
    expect(byId(h, 'receipt-status')?.textContent).toContain('Confirmada');
    expect(text(h)).toContain('Entrega en puerta 2');
    for (const header of ['Código', 'Producto', 'Ordenado', 'Recibido', 'Diferencia', 'Costo', 'Subtotal']) expect(text(h)).toContain(header);
  });

  it('tells about the shortfall and its pending adjustment', async () => {
    const h = await open(
      receipt({
        status: 'PARTIAL',
        shortfallPieces: 2,
        adjustment: { id: 'a1', number: 'AJ-000007', status: 'PENDING_APPROVAL', totalValue: '400.00' },
        lines: [{ id: 'l1', orderItemId: 'i1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', pending: 10, received: 8, difference: -2, unitCost: '200.0000', subtotal: '1600.00' }],
      }),
    );
    expect(byId(h, 'receipt-shortfall')?.textContent).toContain('2 piezas no llegaron');
    expect(byId(h, 'receipt-shortfall')?.textContent).toContain('AJ-000007');
    expect(byId(h, 'receipt-status')?.textContent).toContain('Parcial');
    expect(text(h)).toContain('−2');
  });

  it('opens the kardex of the warehouse and the invoice form of the receipt', async () => {
    const h = await open(receipt());
    const router = TestBed.inject(Router);
    (byId(h, 'receipt-kardex') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/inventory/kardex?productId=p1&warehouseId=w1');
    await h.navigateByUrl('/purchasing/receipts/r1', ReceiptDetailPage);
    http.expectOne('/api/v1/purchasing/receipts/r1').flush(receipt());
    h.detectChanges();
    (byId(h, 'receipt-register-invoice') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/invoices/new?receiptId=r1');
  });

  it('hides "Registrar factura de compra" from who cannot record invoices', async () => {
    const h = await open(receipt(), ['purchasing.receipts.view']);
    expect(byId(h, 'receipt-register-invoice')).toBeNull();
    expect(byId(h, 'receipt-kardex')).not.toBeNull();
  });

  it('shows the no-permission and the error states', async () => {
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para ver esta recepción');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'GOODS_RECEIPT_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar la recepción');
    expect(text(missing)).toContain('No encontramos la recepción.');
  });
});
