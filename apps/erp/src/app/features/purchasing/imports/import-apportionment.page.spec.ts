import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ApportionmentPreview, ImportFileDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ImportApportionmentPage } from './import-apportionment.page';
import { importFile, preview } from './imports.testing';

@Component({ template: '' })
class StubPage {}

describe('ImportApportionmentPage', () => {
  let http: HttpTestingController;
  let success: jest.SpyInstance;

  async function open(opts: { file?: ImportFileDetail; preview?: ApportionmentPreview } = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/imports/:id/apportionment', component: ImportApportionmentPage },
          { path: 'purchasing/imports/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(['purchasing.imports.manage'])) },
      ],
    });
    success = jest.spyOn(TestBed.inject(ToastService), 'success');
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/imports/f1/apportionment', ImportApportionmentPage);
    http.expectOne('/api/v1/purchasing/imports/f1').flush(opts.file ?? importFile({ status: 'RECEIVED' }));
    http.expectOne('/api/v1/purchasing/imports/branches').flush([
      { id: 'b1', name: 'Huayna Kapac' },
      { id: 'b2', name: 'Sucursal central' },
    ]);
    harness.detectChanges();
    if (opts.preview !== null) http.expectOne((r) => r.url === '/api/v1/purchasing/imports/f1/apportionment').flush(opts.preview ?? preview());
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const chip = (h: RouterTestingHarness, id: string) => (byId(h, id)?.querySelector('button, [role="button"], input') ?? byId(h, id)) as HTMLElement;
  afterEach(() => http.verify());

  it('shows the factor and, per product, unit FOB, expenses, final cost, stock, current cost and new average', async () => {
    const h = await open();
    expect(byId(h, 'apportion-factor')?.textContent).toContain('23,98 %');
    expect(byId(h, 'apportion-expenses')?.textContent).toContain('Bs 10.347,32');
    expect(byId(h, 'apportion-row-6205-2RS')?.textContent).toContain('3451.8000');
    expect(byId(h, 'apportion-row-6205-2RS')?.textContent).toContain('6678.00');
    expect(byId(h, 'apportion-row-6205-2RS')?.textContent).toContain('3300.1234');
    for (const header of ['Producto', 'Cantidad', 'FOB unitario (Bs)', 'Gastos (Bs)', 'Costo final (Bs)', 'Stock', 'Costo actual', 'Nuevo promedio']) expect(text(h)).toContain(header);
    for (const label of ['Valor FOB', 'Peso', 'Cantidad', 'Todos los productos', 'Solo los recibidos']) expect(text(h)).toContain(label);
  });

  it('hides the current cost and the new average from who may not see costs', async () => {
    const h = await open({ preview: preview({ canViewCosts: false, items: preview().items.map((item) => ({ ...item, currentCost: null, newAverage: null })) }) });
    expect(text(h)).not.toContain('Nuevo promedio');
    expect(text(h)).toContain('Tu rol no ve los costos');
    expect(byId(h, 'apportion-row-6205-2RS')?.textContent).not.toContain('3300.1234');
  });

  it('reads the preview again with the basis and scope that were chosen, and the branch', async () => {
    const h = await open();
    chip(h, 'basis-WEIGHT').click();
    h.detectChanges();
    const byWeight = http.expectOne((r) => r.url === '/api/v1/purchasing/imports/f1/apportionment');
    expect(byWeight.request.params.get('basis')).toBe('WEIGHT');
    expect(byWeight.request.params.get('scope')).toBe('ALL_PRODUCTS');
    expect(byWeight.request.params.get('branchId')).toBe('b1');
    byWeight.flush(preview({ basis: 'WEIGHT' }));
    h.detectChanges();
    chip(h, 'scope-RECEIVED_ONLY').click();
    h.detectChanges();
    const received = http.expectOne((r) => r.url === '/api/v1/purchasing/imports/f1/apportionment');
    expect(received.request.params.get('basis')).toBe('WEIGHT');
    expect(received.request.params.get('scope')).toBe('RECEIVED_ONLY');
    received.flush(preview({ basis: 'WEIGHT', scope: 'RECEIVED_ONLY' }));
  });

  it('starts with only the received products when the file did not arrive whole', async () => {
    const h = await open({ file: importFile({ status: 'IN_CUSTOMS' }) });
    expect(byId(h, 'scope-RECEIVED_ONLY')?.getAttribute('aria-pressed') ?? byId(h, 'scope-RECEIVED_ONLY')?.querySelector('[aria-pressed]')?.getAttribute('aria-pressed')).not.toBe('false');
  });

  it('says why when the preview cannot be calculated (a product without weight)', async () => {
    const h = await open();
    chip(h, 'basis-WEIGHT').click();
    http.expectOne((r) => r.url === '/api/v1/purchasing/imports/f1/apportionment').flush({ code: 'IMPORT_FILE_WEIGHT_MISSING', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(byId(h, 'apportion-error')?.textContent).toContain('necesitan su peso');
    expect((byId(h, 'apportion-confirm') as HTMLButtonElement).disabled).toBe(true);
  });

  it('confirms through CO-17: warns that it cannot be undone, sends the decision and the comment, and goes to the closed file', async () => {
    const h = await open();
    (byId(h, 'apportion-confirm') as HTMLButtonElement).click();
    h.detectChanges();
    expect(document.querySelector('[data-testid="confirm-warning"]')?.textContent).toContain('No se puede deshacer');
    expect(document.querySelector('[data-testid="confirm-summary"]')?.textContent).toContain('Valor FOB');
    expect(document.querySelector('[data-testid="confirm-summary"]')?.textContent).toContain('23,98 %');
    const comment = document.querySelector('[data-testid="confirm-comment"]') as HTMLTextAreaElement;
    comment.value = ' Cierre de noviembre ';
    comment.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
    (document.querySelector('[data-testid="confirm-submit"]') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/imports/f1/confirm');
    expect(request.request.body).toEqual({ basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', branchId: 'b1', decision: 'UPDATE', comment: 'Cierre de noviembre', expectedUpdatedAt: '2026-11-10T15:00:00.000Z' });
    request.flush(importFile({ status: 'CLOSED' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/imports/f1');
    expect(success).toHaveBeenCalledWith('Expediente IMP-007 confirmado');
  });

  it('keeps the current cost when asked, and shows the error of the server in the dialog', async () => {
    const h = await open();
    (byId(h, 'apportion-confirm') as HTMLButtonElement).click();
    h.detectChanges();
    const keep = Array.from(document.querySelectorAll('rs-radio-card')).find((node) => node.textContent?.includes('Mantener costo actual')) as HTMLElement;
    keep.click();
    h.detectChanges();
    (document.querySelector('[data-testid="confirm-submit"]') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/confirm').flush({ code: 'IMPORT_FILE_NOT_RECEIVED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(document.querySelector('[data-testid="confirm-error"]')?.textContent).toContain('todavía no llegó completo');
    expect(TestBed.inject(Router).url).toBe('/purchasing/imports/f1/apportionment');
  });

  it('cannot confirm a file that is closed or has nothing received', async () => {
    const h = await open({ file: importFile({ status: 'CLOSED', canConfirm: false }) });
    expect(byId(h, 'apportion-not-confirmable')).not.toBeNull();
    expect((byId(h, 'apportion-confirm') as HTMLButtonElement).disabled).toBe(true);
  });
});
