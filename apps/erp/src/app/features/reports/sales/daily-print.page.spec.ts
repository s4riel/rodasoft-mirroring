import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ContextStore } from '../../../core/context.store';
import { DailyPrintPage } from './daily-print.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('DailyPrintPage', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: DailyPrintPage }]),
        { provide: ContextStore, useValue: { company: signal({ legalName: 'Rodalaser S.R.L.', nit: '1020304050' }), branches: signal([{ id: 'b0', name: 'Panamericana' }]) } },
      ],
    });
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('loads one day of one branch, draws it and opens the print dialog', async () => {
    const print = jest.fn();
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/?from=2026-12-03&to=2026-12-03&branchId=b0&origin=POS', DailyPrintPage);
    jest.spyOn(page as unknown as { print(): void }, 'print').mockImplementation(print);
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/reports/sales/daily');
    expect([req.request.params.get('from'), req.request.params.get('branchId'), req.request.params.get('origin')]).toEqual(['2026-12-03', 'b0', 'POS']);
    req.flush({
      range: { from: '2026-12-03', to: '2026-12-03' },
      columns: [{ key: 'number', label: 'Venta', kind: 'text' }, { key: 'total', label: 'Total', kind: 'money' }],
      kpis: [{ key: 'net-sales', value: '40.00', unit: 'BOB' }, { key: 'cash', value: '40.00', unit: 'BOB' }],
      rows: [{ id: 's1', number: 'V-1', total: '40.00' }],
      totals: { total: '40.00' },
      generatedAt: '2026-12-17T14:30:00Z',
    });
    harness.detectChanges();
    jest.runOnlyPendingTimers();

    const sheet = text(harness.routeNativeElement);
    expect(sheet).toContain('Reporte diario de ventas');
    expect(sheet).toContain('Rodalaser S.R.L. · NIT 1020304050');
    expect(sheet).toContain('03/12/2026 · Panamericana · Montos en Bs');
    expect(sheet).toContain('Efectivo');
    expect(sheet).toContain('V-1');
    expect(print).toHaveBeenCalled();
  });

  it('says there is no permission when the API refuses', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?from=2026-12-03&to=2026-12-03', DailyPrintPage);
    TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/reports/sales/daily').flush({ code: 'FORBIDDEN', message: 'No' }, { status: 403, statusText: 'Forbidden' });
    harness.detectChanges();

    expect(text(harness.routeNativeElement)).toContain('No tienes permiso para ver este reporte');
  });
});
