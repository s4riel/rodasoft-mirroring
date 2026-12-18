import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import { ALL_BRANCHES, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { ReportAreaPage } from './report-area.page';
import { FINANCE_REPORTS, PURCHASING_REPORTS, type ReportDef } from './report-areas';
import { REPORTS_ROUTES } from './reports.routes';
import { ReportTablePage } from './shared/report-table.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const result = (over: Partial<ReportResult<ReportRow>> = {}): ReportResult<ReportRow> => ({
  range: { from: '2026-12-01', to: '2026-12-31' },
  columns: [
    { key: 'name', label: 'Cliente', kind: 'text' },
    { key: 'total', label: 'Total (Bs)', kind: 'money' },
  ],
  kpis: [{ key: 'receivables-total', value: '100.00', unit: 'BOB' }],
  rows: [{ id: 'c1', name: 'Taller Sur', total: '100.00' }],
  generatedAt: '2026-12-17T14:30:00Z',
  ...over,
});

const def = (path: string): ReportDef => [...PURCHASING_REPORTS, ...FINANCE_REPORTS].find((r) => r.path === path) as ReportDef;

async function open(report: ReportDef, url = '/') {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  jest.setSystemTime(new Date('2026-12-17T15:00:00Z'));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', component: ReportTablePage, data: { report } }]),
      { provide: ToastService, useValue: { success: jest.fn(), danger: jest.fn() } },
      { provide: ContextStore, useValue: { branchId: signal(ALL_BRANCHES), branches: signal([{ id: 'b0', name: 'Central' }]), can: () => true } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, ReportTablePage);
  return { harness, http: TestBed.inject(HttpTestingController) };
}

describe('purchasing and finance report definitions', () => {
  it('defines every report under its area with the API path', () => {
    expect(PURCHASING_REPORTS.map((r) => r.path)).toEqual(['purchasing/by-supplier', 'purchasing/to-receive']);
    expect(FINANCE_REPORTS.map((r) => r.path)).toEqual(['finance/aging', 'finance/cash-flow', 'finance/gross-profit']);
    expect(FINANCE_REPORTS.find((r) => r.path === 'finance/gross-profit')?.requires).toBe('inventory.costs.view');
  });

  it('registers the Compras and Finanzas areas instead of "Disponible próximamente"', () => {
    const areas = (REPORTS_ROUTES[0].children ?? []).filter((route) => ['purchasing', 'finance'].includes(route.path ?? ''));
    for (const area of areas) expect(area.children?.length).toBeGreaterThan(1);
    expect(areas).toHaveLength(2);
  });
});

describe('purchasing and finance reports (HU-REP-03, HU-REP-04)', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('aging: asks for the side, draws the buckets as a chart and hides the date range of a snapshot', async () => {
    const { harness, http } = await open(def('finance/aging'), '/?side=payables');
    const req = http.expectOne((r) => r.url === '/api/v1/reports/finance/aging');
    expect(req.request.params.get('side')).toBe('payables');
    req.flush(
      result({ series: [{ key: 'aging', label: 'Por pagar por antigüedad', points: [{ x: '0 a 30 días', y: '896.00' }, { x: '31 a 60 días', y: '100.00' }] }] }),
    );
    harness.detectChanges();

    const page = text(harness.routeNativeElement);
    expect(page).toContain('Antigüedad de saldos');
    expect(page).toContain('Por cobrar'); // the KPI of the result
    expect(page).toContain('0 a 30 días');
    expect(harness.routeNativeElement?.querySelector('rs-bar-chart')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('rs-date-range-picker')).toBeNull();
  });

  it('cash flow: draws the net per period as a line', async () => {
    const { harness, http } = await open(def('finance/cash-flow'));
    const req = http.expectOne((r) => r.url === '/api/v1/reports/finance/cash-flow');
    expect(req.request.params.get('granularity')).toBe('month');
    req.flush(
      result({
        kpis: [{ key: 'cash-net', value: '-77.56', unit: 'BOB' }],
        series: [{ key: 'net', label: 'Flujo neto', points: [{ x: 'noviembre 2026', y: '10.00' }, { x: 'diciembre 2026', y: '-77.56' }] }],
      }),
    );
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('rs-line-chart')).not.toBeNull();
    expect(text(harness.routeNativeElement)).toContain('Flujo neto');
    expect(harness.routeNativeElement?.querySelector('rs-date-range-picker')).not.toBeNull();
  });

  it('purchases by supplier: compares with the previous period when asked', async () => {
    const { http } = await open(def('purchasing/by-supplier'), '/?compare=true');
    const req = http.expectOne((r) => r.url === '/api/v1/reports/purchasing/by-supplier');
    expect(req.request.params.get('compare')).toBe('true');
    req.flush(result());
  });
});

describe('the tabs of the finance area', () => {
  async function tabs(can: (permission: string) => boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'reports', component: ReportAreaPage, data: { tabs: FINANCE_REPORTS.map((r) => ({ label: r.label, path: r.path, ...(r.requires ? { permission: r.requires } : {}) })) } }]),
        { provide: ContextStore, useValue: { can } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/reports', ReportAreaPage);
    return text(harness.routeNativeElement);
  }

  it('hides gross profit without inventory.costs.view', async () => {
    const without = await tabs((p) => p !== 'inventory.costs.view');
    expect(without).toContain('Flujo de caja');
    expect(without).not.toContain('Utilidad bruta');
  });

  it('shows gross profit with inventory.costs.view', async () => {
    expect(await tabs(() => true)).toContain('Utilidad bruta');
  });
});
