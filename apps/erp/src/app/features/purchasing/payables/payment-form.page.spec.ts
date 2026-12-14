import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PaymentFormContext, SupplierListItem, SupplierPaymentDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { PaymentFormPage } from './payment-form.page';

@Component({ template: '' })
class StubPage {}

const supplier: SupplierListItem = {
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'VERIFIED',
  status: 'ACTIVE',
  purchasesCount: 3,
  balance: '0.00',
  termLabel: '30 días',
};
const context = (over: Partial<PaymentFormContext> = {}): PaymentFormContext => ({
  accounts: [
    { id: 'a1', name: 'Cuenta principal', bankName: 'Banco Unión', accountLabel: '···4521', currency: 'BOB' },
    { id: 'a2', name: 'Cuenta USD', bankName: 'Banco Mercantil', accountLabel: '···9900', currency: 'USD' },
  ],
  allowPartialPayments: true,
  invoices: [
    { invoiceId: 'i1', invoiceNumber: 'F-1', documentKind: 'INVOICE', withholdingKind: 'GOODS', date: '2026-10-13', dueDate: '2026-11-12', currency: 'BOB', total: '4800.00', balance: '3000.00', status: 'OVERDUE' },
    { invoiceId: 'i2', invoiceNumber: 'F-2', documentKind: 'INVOICE', withholdingKind: 'GOODS', date: '2026-11-01', dueDate: '2026-12-01', currency: 'BOB', total: '500.00', balance: '500.00', status: 'CURRENT' },
    { invoiceId: 'i3', invoiceNumber: 'F-3', documentKind: 'INVOICE', withholdingKind: 'GOODS', date: '2026-11-01', dueDate: '2026-12-01', currency: 'USD', total: '100.00', balance: '100.00', status: 'CURRENT' },
  ],
  ...over,
});

describe('PaymentFormPage', () => {
  let http: HttpTestingController;
  let success: jest.SpyInstance;
  let page: PaymentFormPage;

  async function open(url = '/purchasing/payables/payments/new?supplierId=s1', body: PaymentFormContext | null = context()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/payables/payments/new', component: PaymentFormPage },
          { path: 'purchasing/payables/payments/:id', component: StubPage },
          { path: 'purchasing/payables', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(['purchasing.payments.manage'])) },
      ],
    });
    success = jest.spyOn(TestBed.inject(ToastService), 'success');
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    page = await harness.navigateByUrl(url, PaymentFormPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [supplier], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    if (body) http.expectOne((r) => r.url === '/api/v1/purchasing/payments/new').flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = (h: RouterTestingHarness, id: string, value: string) => {
    const input = byId(h, id) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('lists the documents of the supplier with their balance and adds the amounts typed, in the currency of the documents', async () => {
    const h = await open();
    expect(text(h)).toContain('F-1');
    expect(text(h)).toContain('Bs 3000.00');
    type(h, 'amount-i1', '1500,50');
    type(h, 'amount-i2', '500');
    expect(byId(h, 'payment-total')?.textContent).toContain('Bs 2.000,50');
    (byId(h, 'all-i1') as HTMLButtonElement).click();
    h.detectChanges();
    expect((byId(h, 'amount-i1') as HTMLInputElement).value).toBe('3000.00');
    expect(byId(h, 'payment-total')?.textContent).toContain('Bs 3.500,00');
  });

  it('starts with the invoice it was opened from at its whole balance', async () => {
    const h = await open('/purchasing/payables/payments/new?supplierId=s1&invoiceId=i2');
    expect((byId(h, 'amount-i2') as HTMLInputElement).value).toBe('500.00');
    expect((byId(h, 'amount-i1') as HTMLInputElement).value).toBe('');
  });

  it('asks for the supplier, a document and its amount, and an account before it saves', async () => {
    const h = await open('/purchasing/payables/payments/new', context({ invoices: [] }));
    (byId(h, 'payment-pay') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(h)).toContain('Elige el proveedor.');
    expect(text(h)).toContain('Elige la cuenta de pago.');
    http.expectNone('/api/v1/purchasing/payments');
  });

  it('refuses amounts above the balance and mixed currencies', async () => {
    const h = await open();
    type(h, 'amount-i1', '3000.01');
    (byId(h, 'payment-pay') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(h)).toContain('sin pasar del saldo');
    http.expectNone('/api/v1/purchasing/payments');
    type(h, 'amount-i1', '100');
    type(h, 'amount-i3', '10');
    h.detectChanges();
    expect(text(h)).toContain('Un pago cubre documentos de una sola moneda.');
  });

  it('registers the payment with the account of the currency and goes to it', async () => {
    const h = await open();
    type(h, 'amount-i1', '1000');
    (page as unknown as { setAccount: (value: unknown) => void }).setAccount('a1');
    type(h, 'payment-reference', 'TRF-001');
    (byId(h, 'payment-pay') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/payments');
    expect(request.request.body).toMatchObject({
      supplierId: 's1',
      paymentAccountId: 'a1',
      method: 'TRANSFER',
      reference: 'TRF-001',
      allocations: [{ invoiceId: 'i1', amount: '1000.00' }],
      schedule: false,
    });
    request.flush({ id: 'p1', number: 'PG-0009' } as SupplierPaymentDetail);
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/payables/payments/p1');
    expect(success).toHaveBeenCalledWith('Pago PG-0009 registrado');
  });

  it('previews the withholding of a receipt, shows what leaves the bank and sends "asumir retención"', async () => {
    const receipt = { invoiceId: 'i4', invoiceNumber: 'R-1', documentKind: 'NO_INVOICE' as const, withholdingKind: 'SERVICES' as const, date: '2026-11-01', dueDate: '2026-12-01', currency: 'BOB' as const, total: '1000.00', balance: '1000.00', status: 'CURRENT' as const };
    const h = await open('/purchasing/payables/payments/new?supplierId=s1', context({ invoices: [receipt] }));
    type(h, 'amount-i4', '1000');
    const preview = http.expectOne('/api/v1/purchasing/payments/withholding-preview');
    expect(preview.request.body).toMatchObject({ supplierId: 's1', assume: false, allocations: [{ invoiceId: 'i4', amount: '1000.00' }] });
    preview.flush({ rows: [{ invoiceId: 'i4', kind: 'SERVICES', base: '1000.00', iueAmount: '125.00', itAmount: '30.00', total: '155.00', netToSupplier: '845.00' }], total: '155.00' });
    h.detectChanges();
    expect(text(h)).toContain('155,00');
    expect(byId(h, 'payment-bank')?.textContent).toContain('845,00');
    (page as unknown as { assume: { set(v: boolean): void } }).assume.set(true);
    h.detectChanges();
    http.expectOne('/api/v1/purchasing/payments/withholding-preview').flush({ rows: [], total: '177.14' });
    h.detectChanges();
    expect(byId(h, 'payment-bank')?.textContent).toContain('1.000,00');
    (page as unknown as { setAccount: (value: unknown) => void }).setAccount('a1');
    (byId(h, 'payment-pay') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/payments');
    expect(request.request.body.assumeWithholding).toBe(true);
    request.flush({ id: 'p1', number: 'PG-0009' } as SupplierPaymentDetail);
  });

  it('schedules a payment', async () => {
    const h = await open();
    type(h, 'amount-i2', '500');
    (page as unknown as { setAccount: (value: unknown) => void }).setAccount('a1');
    (byId(h, 'payment-schedule') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/payments');
    expect(request.request.body).toMatchObject({ schedule: true });
    request.flush({ id: 'p2', number: 'PG-0010' } as SupplierPaymentDetail);
    await h.fixture.whenStable();
    expect(success).toHaveBeenCalledWith('Pago PG-0010 programado');
  });

  it('shows the error of the server and stays on the form', async () => {
    const h = await open();
    type(h, 'amount-i1', '100');
    (page as unknown as { setAccount: (value: unknown) => void }).setAccount('a1');
    (byId(h, 'payment-pay') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/payments').flush({ code: 'SUPPLIER_PAYMENT_EXCEEDS_BALANCE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(byId(h, 'payment-error')?.textContent).toContain('supera lo que todavía se debe');
  });

  it('says there is nothing to pay for a supplier without documents, and makes the amounts read-only when partial payments are off', async () => {
    const empty = await open('/purchasing/payables/payments/new?supplierId=s1', context({ invoices: [] }));
    expect(byId(empty, 'payment-no-invoices')).not.toBeNull();
    TestBed.resetTestingModule();
    const whole = await open('/purchasing/payables/payments/new?supplierId=s1', context({ allowPartialPayments: false }));
    expect((byId(whole, 'amount-i1') as HTMLInputElement).readOnly).toBe(true);
  });

  it('shows the no-permission state', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'purchasing/payables/payments/new', component: PaymentFormPage }]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/payables/payments/new', PaymentFormPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: [], total: 0, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    http.expectOne((r) => r.url === '/api/v1/purchasing/payments/new').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h.detectChanges();
    expect(text(h)).toContain('No tienes permiso para registrar pagos');
  });
});
