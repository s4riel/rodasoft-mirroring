import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ImportFileListItem, ImportFileListResponse } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { ImportsPage } from './imports.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<ImportFileListItem> = {}): ImportFileListItem => ({
  id: 'f1',
  number: 'IMP-007',
  orderId: 'o1',
  orderNumber: 'OC-0032',
  supplierId: 's1',
  supplierName: 'SKF Sweden',
  currency: 'USD',
  fobTotal: '6200.00',
  status: 'IN_CUSTOMS',
  createdAt: '2026-11-01T15:00:00.000Z',
  ...over,
});
const response = (items: ImportFileListItem[], over: Partial<ImportFileListResponse> = {}): ImportFileListResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  totals: { BOB: '0.00', USD: '6200.00' },
  empty: false,
  ...over,
});

describe('ImportsPage', () => {
  let http: HttpTestingController;

  async function open(url = '/imports', granted = ['purchasing.imports.view', 'purchasing.suppliers.view']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'imports', component: ImportsPage }, { path: 'purchasing/imports/:id', component: StubPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ImportsPage);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({
      items: [
        { id: 's1', code: 'PR-004', name: 'SKF Sweden', origin: 'FOREIGN' },
        { id: 's2', code: 'PR-001', name: 'Andina', origin: 'DOMESTIC' },
      ],
      total: 2,
      page: 1,
      pageSize: 100,
      totals: { BOB: '0.00', USD: '0.00' },
    });
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: ImportFileListResponse) => {
    http.expectOne((r) => r.url === '/api/v1/purchasing/imports').flush(body);
    h.detectChanges();
  };
  const text = (h: RouterTestingHarness) => (h.routeNativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
  afterEach(() => http.verify());

  it('shows file, supplier with its order, date, FOB and status', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 'f2', number: 'IMP-008', status: 'CLOSED', fobTotal: '900.00' })]));
    expect(text(h)).toContain('IMP-007');
    expect(text(h)).toContain('SKF Sweden · OC-0032');
    expect(text(h)).toContain('01/11/2026');
    expect(text(h)).toContain('USD 6.200,00');
    expect(text(h)).toContain('En aduana');
    expect(text(h)).toContain('Cerrado');
    for (const header of ['Expediente', 'Proveedor · Orden', 'Fecha', 'FOB', 'Estado']) expect(text(h)).toContain(header);
  });

  it('adds the FOB of each currency apart in the total row', async () => {
    const h = await open();
    flush(h, response([item()], { totals: { BOB: '100.00', USD: '6200.00' } }));
    expect(text(h)).toContain('Bs 100,00 · USD 6.200,00');
    expect(text(h)).toContain('1 expediente');
  });

  it('builds the query from the URL and drops a filter that is not valid', async () => {
    const h = await open('/imports?q=imp&supplierId=0190f2c3-7a1b-7c3d-8e4f-123456789abc&status=SHIPPED&period=2026-11&page=2');
    const request = http.expectOne((r) => r.url === '/api/v1/purchasing/imports');
    expect(request.request.params.get('q')).toBe('imp');
    expect(request.request.params.get('supplierId')).toBe('0190f2c3-7a1b-7c3d-8e4f-123456789abc');
    expect(request.request.params.get('status')).toBe('SHIPPED');
    expect(request.request.params.get('period')).toBe('2026-11');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
    TestBed.resetTestingModule();
    const h2 = await open('/imports?supplierId=nope&status=LOST&period=2026-13');
    const request2 = http.expectOne((r) => r.url === '/api/v1/purchasing/imports');
    for (const key of ['supplierId', 'status', 'period']) expect(request2.request.params.has(key)).toBe(false);
    request2.flush(response([item()]));
    h2.detectChanges();
  });

  it('shows the empty state (the files open by themselves), "no results", the error and the no-permission state', async () => {
    const h = await open();
    flush(h, response([], { empty: true }));
    expect(text(h)).toContain('Aún no hay expedientes de importación');
    expect(text(h)).toContain('Se abren solos');
    TestBed.resetTestingModule();
    const h2 = await open('/imports?q=zzz');
    flush(h2, response([]));
    expect(text(h2)).toContain('No encontramos expedientes');
    TestBed.resetTestingModule();
    const h3 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/imports').flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Error' });
    h3.detectChanges();
    expect(text(h3)).toContain('No pudimos cargar las importaciones');
    TestBed.resetTestingModule();
    const h4 = await open();
    http.expectOne((r) => r.url === '/api/v1/purchasing/imports').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h4.detectChanges();
    expect(text(h4)).toContain('No tienes permiso para ver las importaciones');
  });
});
