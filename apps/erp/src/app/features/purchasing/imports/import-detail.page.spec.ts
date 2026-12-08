import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ImportFileDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { ImportDetailPage } from './import-detail.page';
import { importFile } from './imports.testing';

@Component({ template: '' })
class StubPage {}

describe('ImportDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: ImportFileDetail | { failure: { status: number; code: string } }, granted = ['purchasing.imports.view', 'purchasing.imports.manage']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/imports/:id', component: ImportDetailPage },
          { path: 'purchasing/imports/:id/costs', component: StubPage },
          { path: 'purchasing/imports/:id/apportionment', component: StubPage },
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
    await harness.navigateByUrl('/purchasing/imports/f1', ImportDetailPage);
    const request = http.expectOne('/api/v1/purchasing/imports/f1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => http.verify());

  it('shows the timeline with "En aduana (DUI pendiente)", the indicators and the products with what was received', async () => {
    const h = await open(importFile());
    expect(text(h)).toContain('Expediente IMP-007');
    for (const step of ['Orden enviada', 'Embarcado', 'En aduana (DUI pendiente)', 'Recibido', 'Cerrado']) expect(text(h)).toContain(step);
    expect(byId(h, 'import-kpi-fob')?.textContent).toContain('USD 6.200,00');
    expect(text(h)).toContain('SKF Sweden');
    expect(text(h)).toContain('Bs 6,9600');
    expect(text(h)).toContain('DUI pendiente');
    expect(byId(h, 'import-kpi-costs')?.textContent).toContain('Pendientes');
    expect(byId(h, 'import-status')?.textContent).toContain('En aduana');
    expect(text(h)).toContain('6205-2RS');
    expect(text(h)).toContain('USD 4.000,00');
    expect(text(h)).toContain('RC-0013');
    expect(text(h)).toContain('Recibido'); // line 1
    expect(el(h).querySelectorAll('rs-status-pill').length).toBeGreaterThan(2);
    for (const header of ['Código', 'Producto', 'Cantidad', 'FOB unitario', 'FOB total', 'Estado']) expect(text(h)).toContain(header);
  });

  it('offers only the actions the status allows', async () => {
    const ordered = await open(importFile({ status: 'ORDERED', canShip: true, canCancel: true, canConfirm: false, receipts: [] }));
    expect(byId(ordered, 'import-ship')).not.toBeNull();
    expect(byId(ordered, 'import-cancel')).not.toBeNull();
    expect(byId(ordered, 'import-arrive')).toBeNull();
    expect(byId(ordered, 'import-apportion')).toBeNull();
    expect(byId(ordered, 'import-costs')).not.toBeNull();
    TestBed.resetTestingModule();
    const shipped = await open(importFile({ status: 'SHIPPED', canArrive: true, canCancel: true, canConfirm: false }));
    expect(byId(shipped, 'import-arrive')).not.toBeNull();
    expect(byId(shipped, 'import-ship')).toBeNull();
    TestBed.resetTestingModule();
    const closed = await open(importFile({ status: 'CLOSED', canEditCosts: false, canConfirm: false, costStatus: 'CONFIRMED', basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', factor: '0.239788', costDecision: 'UPDATE', summary: { lines: [], fobBob: '43152.00', expensesBob: '10347.32', totalBob: '53499.32', expensesOverFob: '0.239788' } }));
    expect(byId(closed, 'import-costs')).toBeNull();
    expect(byId(closed, 'import-apportion')).toBeNull();
    expect(byId(closed, 'import-closed-note')?.textContent).toContain('23,98 %');
    expect(byId(closed, 'import-closed-note')?.textContent).toContain('Se actualizó el costo promedio');
  });

  it('hides the actions from who may only see the files, but still prints', async () => {
    const h = await open(importFile({ status: 'ORDERED', canShip: true, canCancel: true }), ['purchasing.imports.view']);
    for (const id of ['import-ship', 'import-cancel', 'import-costs', 'import-apportion']) expect(byId(h, id)).toBeNull();
    expect(byId(h, 'import-print')).not.toBeNull();
  });

  it('marks the file shipped and in customs with the `updatedAt` it read', async () => {
    const h = await open(importFile({ status: 'ORDERED', canShip: true, canCancel: true }));
    (byId(h, 'import-ship') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/imports/f1/ship');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-11-10T15:00:00.000Z' });
    request.flush(importFile({ status: 'SHIPPED', canShip: false, canArrive: true }));
    h.detectChanges();
    expect(byId(h, 'import-status')?.textContent).toContain('Embarcado');
    (byId(h, 'import-arrive') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/arrive').flush(importFile());
    h.detectChanges();
    expect(byId(h, 'import-status')?.textContent).toContain('En aduana');
  });

  it('cancels the file after confirming, and says so', async () => {
    const h = await open(importFile({ status: 'ORDERED', canShip: true, canCancel: true }));
    (byId(h, 'import-cancel') as HTMLButtonElement).click();
    h.detectChanges();
    (document.querySelector('[data-testid="import-cancel-confirm"]') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/cancel').flush(importFile({ status: 'CANCELLED', canShip: false, canCancel: false, canEditCosts: false, canConfirm: false }));
    h.detectChanges();
    expect(byId(h, 'import-status')?.textContent).toContain('Cancelado');
    expect(byId(h, 'import-cancelled-note')).not.toBeNull();
  });

  it('reloads when the file changed meanwhile, and opens the costs and the apportionment', async () => {
    const h = await open(importFile({ status: 'ORDERED', canShip: true }));
    (byId(h, 'import-ship') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/ship').flush({ code: 'IMPORT_FILE_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    http.expectOne('/api/v1/purchasing/imports/f1').flush(importFile());
    h.detectChanges();
    const router = TestBed.inject(Router);
    (byId(h, 'import-costs') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/imports/f1/costs');
    await h.navigateByUrl('/purchasing/imports/f1', ImportDetailPage);
    http.expectOne('/api/v1/purchasing/imports/f1').flush(importFile());
    h.detectChanges();
    (byId(h, 'import-apportion') as HTMLButtonElement).click();
    await h.fixture.whenStable();
    expect(router.url).toBe('/purchasing/imports/f1/apportionment');
  });

  it('shows the no-permission and the error states', async () => {
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para ver este expediente');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'IMPORT_FILE_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar el expediente');
    expect(text(missing)).toContain('No encontramos el expediente.');
  });
});
