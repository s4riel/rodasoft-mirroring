import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SupplierPaymentDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { PaymentDetailPage } from './payment-detail.page';

@Component({ template: '' })
class StubPage {}

const payment = (over: Partial<SupplierPaymentDetail> = {}): SupplierPaymentDetail => ({
  id: 'p1',
  number: 'PG-0009',
  withholdings: [],
  bankTotal: '0.00',
  status: 'PAID',
  supplier: { id: 's1', code: 'PR-001', name: 'Distribuidora Andina' },
  date: '2026-11-20',
  currency: 'BOB',
  exchangeRate: '1.0000',
  method: 'TRANSFER',
  reference: 'TRF-0042',
  account: { id: 'a1', name: 'Cuenta principal', bankName: 'Banco Unión', accountLabel: '···4521' },
  total: '3500.00',
  lines: [
    { invoiceId: 'i1', invoiceNumber: 'F-1', amount: '3000.00' },
    { invoiceId: 'i2', invoiceNumber: 'F-2', amount: '500.00' },
  ],
  paidAt: '2026-11-20T15:00:00.000Z',
  paidBy: 'Ana Rojas',
  cancelledAt: null,
  createdAt: '2026-11-20T15:00:00.000Z',
  createdBy: 'Ana Rojas',
  updatedAt: '2026-11-20T15:00:00.000Z',
  canPay: false,
  canCancel: false,
  ...over,
});

describe('PaymentDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: SupplierPaymentDetail | { failure: { status: number; code: string } }, granted = ['purchasing.payables.view', 'purchasing.payments.manage']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'purchasing/payables/payments/:id', component: PaymentDetailPage }, { path: 'purchasing/payables/suppliers/:id', component: StubPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/payables/payments/p1', PaymentDetailPage);
    const request = http.expectOne('/api/v1/purchasing/payments/p1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows "Pagado", the total, the account, the reference and what is applied to each invoice', async () => {
    const h = await open(payment());
    expect(text(h)).toContain('Pago PG-0009');
    expect(byId(h, 'payment-status')?.textContent).toContain('Pagado');
    expect(byId(h, 'payment-kpi-total')?.textContent).toContain('Bs 3.500,00');
    expect(text(h)).toContain('Banco Unión ···4521');
    expect(text(h)).toContain('TRF-0042');
    expect(text(h)).toContain('Transferencia');
    expect(text(h)).toContain('F-1');
    expect(text(h)).toContain('Bs 3.000,00');
    expect(byId(h, 'payment-pay-now')).toBeNull();
    expect(byId(h, 'payment-cancel')).toBeNull();
  });

  it('pays a scheduled payment with the `updatedAt` it read', async () => {
    const h = await open(payment({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true }));
    expect(byId(h, 'payment-status')?.textContent).toContain('Programado');
    expect(byId(h, 'payment-scheduled-note')).not.toBeNull();
    (byId(h, 'payment-pay-now') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/payments/p1/pay');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-11-20T15:00:00.000Z' });
    request.flush(payment());
    h.detectChanges();
    expect(byId(h, 'payment-status')?.textContent).toContain('Pagado');
    expect(byId(h, 'payment-pay-now')).toBeNull();
  });

  it('cancels a scheduled payment after confirming', async () => {
    const h = await open(payment({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true }));
    (byId(h, 'payment-cancel') as HTMLButtonElement).click();
    h.detectChanges();
    (document.querySelector('[data-testid="payment-cancel-confirm"]') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/payments/p1/cancel');
    request.flush(payment({ status: 'CANCELLED', cancelledAt: '2026-11-21T10:00:00.000Z', paidAt: null }));
    h.detectChanges();
    expect(byId(h, 'payment-status')?.textContent).toContain('Anulado');
    expect(byId(h, 'payment-cancelled-note')).not.toBeNull();
  });

  it('reloads when the payment changed meanwhile', async () => {
    const h = await open(payment({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true }));
    (byId(h, 'payment-pay-now') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/payments/p1/pay').flush({ code: 'SUPPLIER_PAYMENT_EXCEEDS_BALANCE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    http.expectOne('/api/v1/purchasing/payments/p1').flush(payment({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true }));
    h.detectChanges();
    expect(byId(h, 'payment-status')?.textContent).toContain('Programado');
  });

  it('hides the actions from who cannot manage payments, and shows the no-permission and error states', async () => {
    const view = await open(payment({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true }), ['purchasing.payables.view']);
    expect(byId(view, 'payment-pay-now')).toBeNull();
    expect(byId(view, 'payment-cancel')).toBeNull();
    TestBed.resetTestingModule();
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para ver este pago');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'SUPPLIER_PAYMENT_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar el pago');
  });
});
