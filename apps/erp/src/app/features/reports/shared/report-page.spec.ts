import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ReportResult } from '@rodasoft/domain';
import { ALL_BRANCHES, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../../core/context.store';
import { ReportPage, REPORT_FILTER_DEBOUNCE_MS } from './report-page';

interface Row {
  id: string;
}

@Component({ selector: 'rs-test-report-page', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
class TestReportPage extends ReportPage<Row> {
  protected readonly path = 'sales/summary';
  readonly s = { state: this.state, error: this.errorMessage, result: this.result, range: this.range, branch: this.branchId, layout: this.layoutState, exporting: this.exporting };
  change(action: 'range' | 'branch' | 'compare' | 'reload' | 'pdf', value?: unknown) {
    if (action === 'range') this.setRange(value as never);
    if (action === 'branch') this.setBranch(value as string | null);
    if (action === 'compare') this.setCompare(value as boolean);
    if (action === 'reload') this.reload();
    if (action === 'pdf') this.export('pdf');
  }
}

const result = (over: Partial<ReportResult<Row>> = {}): ReportResult<Row> => ({
  range: { from: '2026-12-01', to: '2026-12-31' },
  kpis: [{ key: 'total', value: '1280.00', unit: 'BOB' }],
  rows: [{ id: 'a' }],
  generatedAt: '2026-12-17T14:30:00Z',
  ...over,
});

const toast = { success: jest.fn(), danger: jest.fn(), warning: jest.fn() };

describe('ReportPage', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    jest.setSystemTime(new Date('2026-12-17T15:00:00Z'));
    toast.success.mockClear();
    toast.danger.mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
    TestBed.inject(HttpTestingController).verify();
  });

  async function open(url = '/', branch: string = ALL_BRANCHES) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: TestReportPage }]),
        { provide: ToastService, useValue: toast },
        { provide: ContextStore, useValue: { branchId: signal(branch) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl(url, TestReportPage);
    const http = TestBed.inject(HttpTestingController);
    return { page, http, router: TestBed.inject(Router) };
  }
  const get = (http: HttpTestingController) => http.expectOne((r) => r.url === '/api/v1/reports/sales/summary');

  it('starts on the current month and loads it', async () => {
    const { page, http } = await open();
    const req = get(http);
    expect(req.request.params.get('from')).toBe('2026-12-01');
    expect(req.request.params.get('to')).toBe('2026-12-31');
    expect(req.request.params.has('branchId')).toBe(false);
    expect(page.s.state()).toBe('loading');
    req.flush(result());
    expect(page.s.state()).toBe('ready');
    expect(page.s.layout()).toBe('ready');
  });

  it('starts on the branch chosen in the context bar', async () => {
    const { http } = await open('/', 'branch-1');
    const req = get(http);
    expect(req.request.params.get('branchId')).toBe('branch-1');
    req.flush(result());
  });

  it('takes its filters from the URL', async () => {
    const { page, http } = await open('/?from=2026-11-01&to=2026-11-15&branchId=b2&compare=true');
    const req = get(http);
    expect([req.request.params.get('from'), req.request.params.get('to'), req.request.params.get('branchId'), req.request.params.get('compare')]).toEqual(['2026-11-01', '2026-11-15', 'b2', 'true']);
    req.flush(result());
    expect(page.s.range()).toEqual({ from: '2026-11-01', to: '2026-11-15' });
  });

  it('writes a changed filter in the URL at once and reloads once the user stops, after 300 ms', async () => {
    const { page, http, router } = await open();
    get(http).flush(result());

    page.change('range', { from: '2026-12-01', to: '2026-12-10' });
    page.change('range', { from: '2026-12-02', to: '2026-12-11' });
    await Promise.resolve();
    jest.advanceTimersByTime(REPORT_FILTER_DEBOUNCE_MS - 1);
    http.expectNone((r) => r.url === '/api/v1/reports/sales/summary');
    jest.advanceTimersByTime(1);
    const req = get(http);
    expect(req.request.params.get('from')).toBe('2026-12-02');
    req.flush(result());
    await jest.runOnlyPendingTimersAsync();
    expect(router.url).toContain('from=2026-12-02');
    expect(router.url).toContain('to=2026-12-11');
  });

  it('cancels the request of an older filter when a newer one is asked', async () => {
    const { page, http } = await open();
    const first = get(http);
    page.change('branch', 'b9');
    jest.advanceTimersByTime(REPORT_FILTER_DEBOUNCE_MS);
    expect(first.cancelled).toBe(true);
    get(http).flush(result());
    expect(page.s.state()).toBe('ready');
  });

  it('is empty when there are no rows and every figure is zero', async () => {
    const { page, http } = await open();
    get(http).flush(result({ rows: [], kpis: [{ key: 'total', value: '0.00', unit: 'BOB' }] }));
    expect(page.s.state()).toBe('empty');
    expect(page.s.layout()).toBe('empty');
  });

  it('is an error with the API message, and reloads on retry', async () => {
    const { page, http } = await open();
    get(http).flush({ code: 'REPORT_TIMEOUT', message: 'slow' }, { status: 503, statusText: 'Unavailable' });
    expect(page.s.state()).toBe('error');
    expect(page.s.error()).toContain('tardó demasiado');
    page.change('reload');
    expect(page.s.state()).toBe('loading');
    get(http).flush(result());
    expect(page.s.state()).toBe('ready');
  });

  it('is forbidden on a 403', async () => {
    const { page, http } = await open();
    get(http).flush({ code: 'NO_PERMISSION', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    expect(page.s.state()).toBe('forbidden');
  });

  it('does not ask the API for a range over 366 days', async () => {
    const { page, http } = await open('/?from=2025-01-01&to=2026-12-31');
    http.expectNone((r) => r.url === '/api/v1/reports/sales/summary');
    expect(page.s.state()).toBe('error');
    expect(page.s.error()).toContain('366');
  });

  it('exports the current filters and saves the file', async () => {
    const { page, http } = await open();
    get(http).flush(result());
    const click = jest.fn();
    const original = document.createElement.bind(document);
    jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = original(tag);
      if (tag === 'a') el.click = click;
      return el;
    });
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();

    page.change('pdf');
    expect(page.s.exporting()).toBe('pdf');
    const req = http.expectOne((r) => r.url === '/api/v1/reports/sales/summary/export');
    expect(req.request.params.get('format')).toBe('pdf');
    req.flush(new Blob(['x']));
    expect(page.s.exporting()).toBeNull();
    expect(click).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
    jest.restoreAllMocks();
  });
});
