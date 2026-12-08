import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SupplierStatement } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import * as fileDownload from '../../../core/file-download';
import { SupplierStatementPage } from './supplier-statement.page';

@Component({ template: '' })
class StubPage {}

const statement = (over: Partial<SupplierStatement> = {}): SupplierStatement => ({
  supplier: { id: 's1', code: 'PR-001', name: 'Distribuidora Andina', currency: 'BOB' },
  invoices: [
    { id: 'i1', invoiceNumber: 'F-1', date: '2026-10-13', dueDate: '2026-11-12', currency: 'BOB', total: '4800.00', balance: '3000.00', status: 'OVERDUE' },
    { id: 'i2', invoiceNumber: 'F-0', date: '2026-09-01', dueDate: '2026-10-01', currency: 'BOB', total: '1000.00', balance: '0.00', status: 'PAID' },
  ],
  payments: [
    { id: 'p1', number: 'PG-0009', date: '2026-11-20', currency: 'BOB', total: '1800.00', method: 'TRANSFER', status: 'PAID' },
    { id: 'p2', number: 'PG-0010', date: '2026-11-25', currency: 'BOB', total: '500.00', method: 'CHEQUE', status: 'SCHEDULED' },
  ],
  balance: '3000.00',
  nextDueDate: '2026-11-12',
  ...over,
});

describe('SupplierStatementPage', () => {
  let http: HttpTestingController;

  async function open(body: SupplierStatement | { failure: { status: number; code: string } }, granted = ['purchasing.payables.view', 'purchasing.payments.manage']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/payables/suppliers/:id', component: SupplierStatementPage },
          { path: 'purchasing/payables/payments/new', component: StubPage },
          { path: 'purchasing/payables/payments/:id', component: StubPage },
          { path: 'purchasing/invoices/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/payables/suppliers/s1', SupplierStatementPage);
    const request = http.expectOne('/api/v1/purchasing/suppliers/s1/statement');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows the open balance, the next due date, the invoices ("Vencida", "Pagada") and the payments ("Aplicado", "Programado")', async () => {
    const h = await open(statement());
    expect(text(h)).toContain('Estado de cuenta · Distribuidora Andina');
    expect(byId(h, 'statement-balance')?.textContent).toContain('Bs 3.000,00');
    expect(byId(h, 'statement-next-due')?.textContent).toContain('12/11/2026');
    expect(text(h)).toContain('F-1');
    expect(text(h)).toContain('Vencida');
    expect(text(h)).toContain('Pagada');
    expect(text(h)).toContain('PG-0009');
    expect(text(h)).toContain('Aplicado');
    expect(text(h)).toContain('Programado');
    expect(text(h)).toContain('Transferencia');
    expect(text(h)).toContain('Cheque');
  });

  it('says so when there are no invoices, no payments and nothing falls due', async () => {
    const h = await open(statement({ invoices: [], payments: [], balance: '0.00', nextDueDate: null }));
    expect(byId(h, 'statement-no-invoices')).not.toBeNull();
    expect(byId(h, 'statement-no-payments')).not.toBeNull();
    expect(byId(h, 'statement-next-due')?.textContent).toContain('Sin vencimientos');
    expect(byId(h, 'statement-balance')?.textContent).toContain('Bs 0,00');
  });

  it('opens the payment form for the supplier, only for who manages payments', async () => {
    const h = await open(statement());
    (byId(h, 'statement-pay') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/payables/payments/new?supplierId=s1');
    TestBed.resetTestingModule();
    const view = await open(statement(), ['purchasing.payables.view']);
    expect(byId(view, 'statement-pay')).toBeNull();
  });

  it('exports the documents of the supplier', async () => {
    const save = jest.spyOn(fileDownload, 'saveBlob').mockImplementation(() => undefined);
    const h = await open(statement());
    (byId(h, 'statement-export') as HTMLButtonElement).click();
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/payables/export');
    expect(request.request.params.get('supplierId')).toBe('s1');
    request.flush(new Blob(['x']));
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'cuentas-por-pagar.xlsx');
  });

  it('shows the no-permission and the error states', async () => {
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para ver este estado de cuenta');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'SUPPLIER_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar el estado de cuenta');
  });
});
