import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseInvoiceDetail, PurchaseInvoiceFormContext, SupplierDetail, SupplierListItem } from '@rodasoft/domain';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { PurchaseInvoiceFormPage } from './invoice-form.page';

@Component({ template: '' })
class StubPage {}

const supplier = (over: Partial<SupplierListItem> = {}): SupplierListItem => ({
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
  ...over,
});
const context = (over: Partial<PurchaseInvoiceFormContext> = {}): PurchaseInvoiceFormContext => ({ usdExchangeRate: '6.9600', supplier: null, order: null, receipt: null, currency: null, suggestedTotal: null, ...over });

describe('PurchaseInvoiceFormPage', () => {
  let http: HttpTestingController;
  let success: jest.SpyInstance;
  let page: PurchaseInvoiceFormPage;

  async function open(opts: { suppliers?: SupplierListItem[]; context?: PurchaseInvoiceFormContext; url?: string; existing?: PurchaseInvoiceDetail } = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/invoices/new', component: PurchaseInvoiceFormPage },
          { path: 'purchasing/invoices/:id/edit', component: PurchaseInvoiceFormPage },
          { path: 'purchasing/invoices/:id', component: StubPage },
          { path: 'purchasing/invoices', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(['purchasing.invoices.record'])) },
      ],
    });
    success = jest.spyOn(TestBed.inject(ToastService), 'success');
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    page = await harness.navigateByUrl(opts.url ?? '/purchasing/invoices/new', PurchaseInvoiceFormPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/invoices/new').flush(opts.context ?? context());
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: opts.suppliers ?? [supplier()], total: 1, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    if (opts.existing) http.expectOne(`/api/v1/purchasing/invoices/${opts.existing.id}`).flush(opts.existing);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const write = (h: RouterTestingHarness, id: string, value: string) => {
    const input = byId(h, id) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
  };
  /** Picks the supplier like the select does (its own spec covers the control) and answers the request for its term. */
  async function chooseSupplier(h: RouterTestingHarness, id = 's1', termDays = 30) {
    (page as unknown as { setSupplier: (value: unknown) => void }).setSupplier(id);
    http.expectOne(`/api/v1/purchasing/suppliers/${id}`).flush({ id, paymentTermDays: termDays } as SupplierDetail);
    h.detectChanges();
  }
  afterEach(() => http.verify({ ignoreCancelled: true }));

  it('computes the due date and the 13 % credit as it is typed: Bs 4.800 on 13/10 + 30 days → 12/11 and Bs 624', async () => {
    const h = await open();
    await chooseSupplier(h);
    write(h, 'invoice-date', '2026-10-13');
    write(h, 'invoice-total', '4800');
    expect(byId(h, 'invoice-due')?.textContent).toContain('12/11/2026');
    expect(byId(h, 'invoice-credit')?.textContent).toContain('Bs 624,00');
  });

  it('asks for the supplier, number, authorization and a total above zero before it saves', async () => {
    const h = await open();
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(h)).toContain('Elige el proveedor.');
    expect(text(h)).toContain('Escribe el número de la factura.');
    expect(text(h)).toContain('Escribe el código de autorización.');
    expect(text(h)).toContain('Escribe un total mayor que cero');
    http.expectNone('/api/v1/purchasing/invoices');
  });

  it('registers the invoice with the typed data and goes to it', async () => {
    const h = await open();
    await chooseSupplier(h);
    write(h, 'invoice-number', ' 12345 ');
    write(h, 'invoice-authorization', '3004005001');
    write(h, 'invoice-date', '2026-10-13');
    write(h, 'invoice-total', '4800,50');
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      supplierId: 's1',
      invoiceNumber: '12345',
      authorizationCode: '3004005001',
      date: '2026-10-13',
      currency: 'BOB',
      total: '4800.50',
      withVatCredit: true,
      draft: false,
      purchaseOrderId: null,
      goodsReceiptId: null,
    });
    request.flush({ id: 'i9', invoiceNumber: '12345' } as PurchaseInvoiceDetail);
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/invoices/i9');
    expect(success).toHaveBeenCalledWith('Factura 12345 registrada');
  });

  it('saves a draft with "Guardar borrador"', async () => {
    const h = await open();
    await chooseSupplier(h);
    write(h, 'invoice-number', '1');
    write(h, 'invoice-authorization', '2');
    write(h, 'invoice-total', '10');
    (byId(h, 'invoice-save-draft') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices');
    expect(request.request.body).toMatchObject({ draft: true });
    request.flush({ id: 'i9', invoiceNumber: '1' } as PurchaseInvoiceDetail);
    await h.fixture.whenStable();
    expect(success).toHaveBeenCalledWith('Borrador de la factura 1 guardado');
  });

  it('warns about an observed NIT: credit switch disabled and Bs 0,00 of credit (CO-20)', async () => {
    const h = await open({ suppliers: [supplier({ nitStatus: 'OBSERVED' })] });
    await chooseSupplier(h);
    write(h, 'invoice-total', '4800');
    expect(byId(h, 'invoice-observed-note')).not.toBeNull();
    expect(el(h).querySelector('rs-switch input')?.hasAttribute('disabled')).toBe(true);
    expect(byId(h, 'invoice-credit')?.textContent).toContain('Bs 0,00');
    write(h, 'invoice-number', '1');
    write(h, 'invoice-authorization', '2');
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    expect(http.expectOne('/api/v1/purchasing/invoices').request.body).toMatchObject({ withVatCredit: false });
  });

  it('starts from the receipt: supplier, currency, total and the links', async () => {
    const h = await open({
      url: '/purchasing/invoices/new?receiptId=r1',
      suppliers: [supplier({ currency: 'USD' })],
      context: context({ supplier: { id: 's1', name: 'Distribuidora Andina', origin: 'DOMESTIC', currency: 'USD' }, order: { id: 'o1', number: 'OC-0034' }, receipt: { id: 'r1', number: 'RC-0012' }, currency: 'USD', suggestedTotal: '3100.00' }),
    });
    http.expectOne('/api/v1/purchasing/suppliers/s1').flush({ id: 's1', paymentTermDays: 30 } as SupplierDetail);
    h.detectChanges();
    expect((byId(h, 'invoice-total') as HTMLInputElement).value).toBe('3100.00');
    expect(byId(h, 'invoice-links')?.textContent).toContain('OC-0034');
    expect(byId(h, 'invoice-links')?.textContent).toContain('RC-0012');
    expect(byId(h, 'invoice-rate')).not.toBeNull();
    expect((byId(h, 'invoice-rate') as HTMLInputElement).value).toBe('Bs 6,9600 por USD');
    write(h, 'invoice-number', '1');
    write(h, 'invoice-authorization', '2');
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    expect(http.expectOne('/api/v1/purchasing/invoices').request.body).toMatchObject({ currency: 'USD', total: '3100.00', purchaseOrderId: 'o1', goodsReceiptId: 'r1' });
  });

  it('hides the authorization and disables the credit for a supplier of the exterior', async () => {
    const h = await open({ suppliers: [supplier({ origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD' })] });
    await chooseSupplier(h);
    expect(byId(h, 'invoice-authorization')).toBeNull();
    expect(text(h)).toContain('no entra al libro de compras');
    expect(el(h).querySelector('rs-switch input')?.hasAttribute('disabled')).toBe(true);
  });

  it('registers a purchase without invoice: no authorization, no credit, in bolivianos, with its withholding kind', async () => {
    const h = await open();
    await chooseSupplier(h);
    (page as unknown as { setDocumentKind: (value: unknown) => void }).setDocumentKind('NO_INVOICE');
    (page as unknown as { setWithholdingKind: (value: unknown) => void }).setWithholdingKind('SERVICES');
    h.detectChanges();
    expect(byId(h, 'invoice-authorization')).toBeNull();
    expect(byId(h, 'invoice-no-credit')).not.toBeNull();
    write(h, 'invoice-number', 'R-77');
    write(h, 'invoice-date', '2026-10-13');
    write(h, 'invoice-total', '1000');
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices');
    expect(request.request.body).toMatchObject({ documentKind: 'NO_INVOICE', withholdingKind: 'SERVICES', authorizationCode: null, currency: 'BOB', withVatCredit: false, total: '1000.00' });
    request.flush({ id: 'i9', invoiceNumber: 'R-77' } as PurchaseInvoiceDetail);
  });

  it('shows the error of the server and stays on the form', async () => {
    const h = await open();
    await chooseSupplier(h);
    write(h, 'invoice-number', '1');
    write(h, 'invoice-authorization', '2');
    write(h, 'invoice-total', '10');
    (byId(h, 'invoice-register') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/invoices').flush({ code: 'PERIOD_CLOSED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(byId(h, 'invoice-error')?.textContent).toContain('período del IVA');
    expect(TestBed.inject(Router).url).toBe('/purchasing/invoices/new');
  });

  it('says why when the form cannot be prepared', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'purchasing/invoices/new', component: PurchaseInvoiceFormPage }]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/purchasing/invoices/new?receiptId=zzz', PurchaseInvoiceFormPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/invoices/new').flush({ code: 'GOODS_RECEIPT_NOT_FOUND', message: 'x' }, { status: 404, statusText: 'Not found' });
    // forkJoin drops the supplier request when the context fails
    h.detectChanges();
    expect(byId(h, 'invoice-load-error')?.textContent).toContain('No encontramos la recepción');
  });
});
