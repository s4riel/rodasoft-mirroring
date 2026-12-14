import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseInvoiceDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { PurchaseInvoiceDetailPage } from './invoice-detail.page';

@Component({ template: '' })
class StubPage {}

const invoice = (over: Partial<PurchaseInvoiceDetail> = {}): PurchaseInvoiceDetail => ({
  id: 'i1',
  invoiceNumber: '12345',
  documentKind: 'INVOICE',
  withholdingKind: 'GOODS',
  authorizationCode: '3004005001',
  status: 'REGISTERED',
  supplier: { id: 's1', code: 'PR-001', name: 'Distribuidora Andina', origin: 'DOMESTIC', nit: '1020304110', nitStatus: 'VERIFIED' },
  date: '2026-10-13',
  dueDate: '2026-11-12',
  paymentTermDays: 30,
  order: { id: 'o1', number: 'OC-0034' },
  receipt: { id: 'r1', number: 'RC-0012' },
  currency: 'BOB',
  exchangeRate: '1.0000',
  total: '4800.00',
  withVatCredit: true,
  vatCredit: '624.00',
  book: { period: '2026-10', status: 'VALID', total: '4800.00', vatCredit: '624.00' },
  notes: null,
  registeredAt: '2026-10-13T15:00:00.000Z',
  createdAt: '2026-10-13T15:00:00.000Z',
  createdBy: 'Ana Rojas',
  updatedAt: '2026-10-13T15:00:00.000Z',
  balance: '4800.00',
  canEdit: false,
  canRegister: false,
  canFixNit: false,
  ...over,
});

describe('PurchaseInvoiceDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: PurchaseInvoiceDetail | { failure: { status: number; code: string } }, granted = ['purchasing.invoices.view', 'purchasing.invoices.record']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/invoices/:id', component: PurchaseInvoiceDetailPage },
          { path: 'purchasing/invoices/:id/edit', component: StubPage },
          { path: 'purchasing/suppliers/:id', component: StubPage },
          { path: 'purchasing/orders/:id', component: StubPage },
          { path: 'purchasing/receipts/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/invoices/i1', PurchaseInvoiceDetailPage);
    const request = http.expectOne('/api/v1/purchasing/invoices/i1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows the figures, the links and what the purchases book holds', async () => {
    const h = await open(invoice());
    expect(text(h)).toContain('Factura 12345');
    expect(byId(h, 'invoice-kpi-total')?.textContent).toContain('Bs 4.800,00');
    expect(byId(h, 'invoice-kpi-credit')?.textContent).toContain('Bs 624,00');
    expect(text(h)).toContain('12/11/2026');
    expect(text(h)).toContain('NIT verificado');
    expect(text(h)).toContain('OC-0034');
    expect(text(h)).toContain('RC-0012');
    expect(byId(h, 'invoice-book')?.textContent).toContain('Octubre 2026');
    expect(byId(h, 'invoice-book')?.textContent).toContain('Válida');
    expect(byId(h, 'invoice-status')?.textContent).toContain('Registrada');
    expect(byId(h, 'invoice-fix-nit')).toBeNull();
    expect(byId(h, 'invoice-observed-note')).toBeNull();
  });

  it('warns about an observed NIT and corrects it: the SIN knows it now', async () => {
    const h = await open(invoice({ status: 'OBSERVED', vatCredit: '0.00', canFixNit: true, supplier: { id: 's1', code: 'PR-001', name: 'Distribuidora Andina', origin: 'DOMESTIC', nit: '9991234567', nitStatus: 'OBSERVED' }, book: { period: '2026-10', status: 'OBSERVED', total: '4800.00', vatCredit: '0.00' } }));
    expect(byId(h, 'invoice-observed-note')?.textContent).toContain('NIT observado');
    expect(byId(h, 'invoice-observed-note')?.textContent).toContain('Bs 0,00');
    (byId(h, 'invoice-fix-nit') as HTMLButtonElement).click();
    h.detectChanges();
    const nit = document.querySelector('[data-testid="invoice-nit"]') as HTMLInputElement;
    nit.value = '1020304555';
    nit.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
    (document.querySelector('[data-testid="invoice-nit-confirm"]') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices/i1/verify-nit');
    expect(request.request.body).toEqual({ nit: '1020304555' });
    request.flush({ verified: true, messages: [], invoice: invoice() });
    h.detectChanges();
    expect(document.querySelector('[data-testid="nit-verified"]')).not.toBeNull();
    expect(byId(h, 'invoice-status')?.textContent).toContain('Registrada');
    expect(byId(h, 'invoice-fix-nit')).toBeNull();
  });

  it('says the SIN still does not know the NIT, and refuses a badly written one before asking', async () => {
    const h = await open(invoice({ status: 'OBSERVED', canFixNit: true }));
    (byId(h, 'invoice-fix-nit') as HTMLButtonElement).click();
    h.detectChanges();
    const nit = document.querySelector('[data-testid="invoice-nit"]') as HTMLInputElement;
    nit.value = 'abc';
    nit.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
    (document.querySelector('[data-testid="invoice-nit-confirm"]') as HTMLButtonElement).click();
    h.detectChanges();
    http.expectNone('/api/v1/purchasing/invoices/i1/verify-nit');
    expect(document.body.textContent).toContain('El NIT no tiene un formato válido.');
    nit.value = '';
    nit.dispatchEvent(new Event('input', { bubbles: true }));
    (document.querySelector('[data-testid="invoice-nit-confirm"]') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices/i1/verify-nit');
    expect(request.request.body).toEqual({ nit: null });
    request.flush({ verified: false, messages: [], invoice: invoice({ status: 'OBSERVED', canFixNit: true }) });
    h.detectChanges();
    expect(document.querySelector('[data-testid="nit-observed"]')).not.toBeNull();
  });

  it('shows the error of the SIAT when it does not answer', async () => {
    const h = await open(invoice({ status: 'OBSERVED', canFixNit: true }));
    (byId(h, 'invoice-fix-nit') as HTMLButtonElement).click();
    h.detectChanges();
    (document.querySelector('[data-testid="invoice-nit-confirm"]') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/invoices/i1/verify-nit').flush({ code: 'SIAT_UNAVAILABLE', message: 'x' }, { status: 503, statusText: 'Unavailable' });
    h.detectChanges();
    expect(document.body.textContent).toContain('El SIAT no responde ahora');
  });

  it('offers "Editar" and "Registrar" on a draft, and registers it with the `updatedAt` it read', async () => {
    const h = await open(invoice({ status: 'DRAFT', canEdit: true, canRegister: true, book: null, vatCredit: '0.00', balance: '0.00' }));
    expect(byId(h, 'invoice-draft-note')).not.toBeNull();
    expect(byId(h, 'invoice-edit')).not.toBeNull();
    (byId(h, 'invoice-register-draft') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/invoices/i1/register');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-10-13T15:00:00.000Z' });
    request.flush(invoice());
    h.detectChanges();
    expect(byId(h, 'invoice-status')?.textContent).toContain('Registrada');
    expect(byId(h, 'invoice-edit')).toBeNull();
  });

  it('hides the actions from who cannot record invoices', async () => {
    const h = await open(invoice({ status: 'DRAFT', canEdit: true, canRegister: true }), ['purchasing.invoices.view']);
    expect(byId(h, 'invoice-edit')).toBeNull();
    expect(byId(h, 'invoice-register-draft')).toBeNull();
  });

  it('shows the no-permission and the error states, and goes to the editor of a draft', async () => {
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para ver esta factura');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'PURCHASE_INVOICE_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar la factura');
    TestBed.resetTestingModule();
    const draft = await open(invoice({ status: 'DRAFT', canEdit: true, canRegister: true }));
    (byId(draft, 'invoice-edit') as HTMLButtonElement).click();
    await draft.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/invoices/i1/edit');
  });
});
