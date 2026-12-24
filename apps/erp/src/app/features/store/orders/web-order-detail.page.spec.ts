import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import type { WebOrderDetail } from '@rodasoft/domain';
import { click, http, storeProviders, text } from '../store.testing';
import { WebOrderDetailPage } from './web-order-detail.page';

const detail = (over: Partial<WebOrderDetail> = {}): WebOrderDetail => ({
  id: 'w1',
  number: 'PED-000007',
  createdAt: '2026-12-22T15:00:00.000Z',
  customerName: 'Juana Flores',
  contactPhone: '70712345',
  fulfillment: 'DELIVERY',
  paymentMethod: 'TRANSFER',
  paymentStatus: 'IN_REVIEW',
  orderStatus: 'OPEN',
  total: '252.50',
  expiresAt: null,
  salesOrderId: 's1',
  customerId: 'c1',
  branchName: 'Casa matriz',
  warehouseName: 'Central',
  lines: [{ productId: 'p1', sku: 'S1', code: 'ABC-1', name: 'Rodamiento', quantity: 2, unitPrice: '118.75', lineTotal: '237.50' }],
  subtotal: '237.50',
  roundingAmount: '0.00',
  goodsTotal: '237.50',
  shippingCost: '15.00',
  shippingZoneName: 'Cercado',
  deliveryAddress: 'Av. Ayacucho 100',
  deliveryReference: null,
  pickupBranchName: null,
  needsTransfer: false,
  gathering: null,
  contact: { name: 'Juana Flores', phone: '70712345', email: null },
  billing: { documentType: 1, documentNumber: '4000001', complement: null, name: 'Juana Flores' },
  notes: null,
  proof: null,
  rejectionReason: null,
  reviewedAt: null,
  reviewedByName: null,
  paymentReference: null,
  ...over,
});

const URL = '/api/v1/store/admin/orders/w1';

describe('WebOrderDetailPage (HU-TIE-01)', () => {
  async function open(order: WebOrderDetail) {
    TestBed.configureTestingModule({ providers: storeProviders([{ path: 'store/orders/:id', component: WebOrderDetailPage }]) });
    const harness = await RouterTestingHarness.create('/store/orders/w1');
    http().expectOne(URL).flush(order);
    harness.detectChanges();
    return { harness, element: harness.routeNativeElement as HTMLElement };
  }
  afterEach(() => http().verify());

  it('shows the order, what to charge and that the shipping is not invoiced', async () => {
    const { element } = await open(detail());

    expect(text(element)).toContain('CI 4000001');
    expect(text(element)).toContain('Av. Ayacucho 100');
    expect(text(element.querySelector('[data-testid="web-order-total"]'))).toContain('252,50');
    expect(text(element)).toContain('el envío');
  });

  it('shows what comes from each branch and creates the transfers once the payment is confirmed', async () => {
    const gathering: WebOrderDetail['gathering'] = {
      complete: false,
      lines: [{ productId: 'p1', code: 'ABC-1', name: 'Rodamiento', quantity: 2, ready: 1, inTransit: 0, elsewhere: 1, missing: 0 }],
      sources: [
        {
          warehouseId: 'w2',
          warehouseName: 'Depósito',
          branchName: 'Sucursal Norte',
          canTransfer: true,
          lines: [{ productId: 'p1', code: 'ABC-1', name: 'Rodamiento', quantity: 1, drafted: 0 }],
        },
      ],
      transfers: [],
    };
    const { harness, element } = await open(detail({ paymentStatus: 'CONFIRMED', gathering }));

    expect(text(element)).toContain('Juntar la mercadería en Casa matriz · Central');
    expect(text(element)).toContain('Primero hay que juntar la mercadería en Casa matriz · Central');
    expect(text(element)).toContain('Desde Sucursal Norte · Depósito');
    expect(text(element)).toContain('1 de 2');
    click('web-order-create-transfers');
    const request = http().expectOne(`${URL}/transfers`);
    expect(request.request.method).toBe('POST');
    request.flush(
      detail({
        paymentStatus: 'CONFIRMED',
        gathering: { ...gathering, sources: [], transfers: [{ id: 't1', number: 'TR-000001', status: 'DRAFT', originName: 'Sucursal Norte · Depósito', pieces: 1, received: 0 }] },
      }),
    );
    harness.detectChanges();
    expect(element.querySelector('a[href="/inventory/transfers/t1"]')?.textContent).toContain('TR-000001');
    expect(element.querySelector('[data-testid="web-order-create-transfers"]')).toBeNull();
  });

  it('asks to dispatch once the goods are gathered', async () => {
    const { element } = await open(detail({ paymentStatus: 'CONFIRMED', gathering: { complete: true, lines: [], sources: [], transfers: [] } }));

    expect(text(element)).toContain('Despacha y factura el pedido desde Ventas.');
    expect(text(element)).not.toContain('Primero hay que juntar');
  });

  it('confirms the payment with the bank operation number', async () => {
    const { harness, element } = await open(detail());

    click('web-order-confirm');
    harness.detectChanges();
    const reference = document.querySelector('#web-order-reference') as HTMLInputElement;
    reference.value = 'OP-9';
    reference.dispatchEvent(new Event('input'));
    click('web-order-confirm-submit');

    const request = http().expectOne(`${URL}/confirm-payment`);
    expect(request.request.body).toEqual({ reference: 'OP-9' });
    request.flush(detail({ paymentStatus: 'CONFIRMED' }));
    harness.detectChanges();
    expect(element.querySelector('[data-testid="web-order-confirm"]')).toBeNull();
    expect(element.querySelector('[data-testid="web-order-sales-link"]')?.getAttribute('href')).toBe('/sales/orders/s1');
  });

  it('needs a reason to reject', async () => {
    const { harness } = await open(detail());

    click('web-order-reject');
    harness.detectChanges();
    click('web-order-reject-submit');
    harness.detectChanges();

    expect(text(document.body)).toContain('Escribe el motivo del rechazo.');
    http().expectNone(`${URL}/reject-payment`);
  });

  it('offers no decision while there is no receipt to review', async () => {
    const { element } = await open(detail({ paymentStatus: 'AWAITING_PROOF' }));

    expect(element.querySelector('[data-testid="web-order-confirm"]')).toBeNull();
    expect(text(element)).toContain('Sin comprobante todavía.');
  });
});
