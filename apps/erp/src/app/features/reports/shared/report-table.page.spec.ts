import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import { ALL_BRANCHES, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../../core/context.store';
import { SALES_REPORTS } from '../report-areas';
import { ReportTablePage } from './report-table.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const result = (over: Partial<ReportResult<ReportRow>> = {}): ReportResult<ReportRow> => ({
  range: { from: '2026-12-01', to: '2026-12-31' },
  columns: [
    { key: 'name', label: 'Sucursal', kind: 'text' },
    { key: 'net', label: 'Venta neta', kind: 'money' },
  ],
  kpis: [{ key: 'net-sales', value: '50.00', unit: 'BOB' }],
  rows: [{ id: 'b0', name: 'Central', net: '20.00' }],
  totals: { net: '50.00' },
  generatedAt: '2026-12-17T14:30:00Z',
  ...over,
});

async function open(url = '/', report = SALES_REPORTS[0], permissions: string[] = []) {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  jest.setSystemTime(new Date('2026-12-17T15:00:00Z'));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', component: ReportTablePage, data: { report } }]),
      { provide: ToastService, useValue: { success: jest.fn(), danger: jest.fn() } },
      { provide: ContextStore, useValue: { branchId: signal(ALL_BRANCHES), branches: signal([{ id: 'b0', name: 'Central' }, { id: 'b1', name: 'Norte' }]), can: (p: string) => permissions.includes(p) } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, ReportTablePage);
  return { harness, http: TestBed.inject(HttpTestingController) };
}
const get = (http: HttpTestingController) => http.expectOne((r) => r.url === '/api/v1/reports/sales/summary');

describe('ReportTablePage', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('asks for the report with its own filters and draws the KPIs, the table and the footer', async () => {
    const { harness, http } = await open();
    const req = get(http);
    expect(req.request.params.get('groupBy')).toBe('branch');
    expect(req.request.params.has('origin')).toBe(false);
    req.flush(result());
    harness.detectChanges();

    const page = text(harness.routeNativeElement);
    expect(page).toContain('Ventas netas');
    expect(page).toContain('Venta neta');
    expect(page).toContain('Bs 50,00');
    expect(page).toContain('Central');
    expect(page).toContain('Bs 20,00');
    expect(page).toContain('Datos al');
  });

  it('keeps the report filters in the URL and sends them', async () => {
    const { http } = await open('/?groupBy=seller&origin=ORDER&from=2026-12-01&to=2026-12-15');
    const req = get(http);
    expect([req.request.params.get('groupBy'), req.request.params.get('origin'), req.request.params.get('to')]).toEqual(['seller', 'ORDER', '2026-12-15']);
    req.flush(result());
  });

  it('shows the empty state of the report when there are no rows', async () => {
    const { harness, http } = await open();
    get(http).flush(result({ rows: [], kpis: [{ key: 'net-sales', value: '0.00', unit: 'BOB' }] }));
    harness.detectChanges();

    expect(text(harness.routeNativeElement)).toContain('No hay ventas en este rango');
  });

  it('shows the error and retries', async () => {
    const { harness, http } = await open();
    get(http).flush({ code: 'REPORT_RANGE_TOO_LARGE', message: 'x' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('rs-report-layout')?.getAttribute('data-state')).toBe('error');
    (harness.routeNativeElement?.querySelector('rs-note button') as HTMLButtonElement).click();
    get(http).flush(result());
  });

  it('says the user cannot see it when the API answers 403', async () => {
    const { harness, http } = await open();
    get(http).flush({ code: 'FORBIDDEN', message: 'No' }, { status: 403, statusText: 'Forbidden' });
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('[data-testid=report-forbidden]')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('rs-report-layout')).toBeNull();
  });
});
