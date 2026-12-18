import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ALL_BRANCHES, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../../core/context.store';
import { AuditLogPage } from './audit-log.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const list = (total: number) => ({
  range: { from: '2026-12-01', to: '2026-12-31' },
  columns: [
    { key: 'createdAt', label: 'Fecha', kind: 'date' },
    { key: 'user', label: 'Usuario', kind: 'text' },
    { key: 'action', label: 'Acción', kind: 'text' },
  ],
  kpis: [{ key: 'audit-events', value: String(total), unit: 'count' }],
  rows: [{ id: '7', createdAt: '2026-12-10', user: 'Ana', action: 'sales.sale.created' }],
  page: { page: 1, size: 50, total },
  generatedAt: '2026-12-17T14:30:00Z',
});

async function open(url = '/') {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  jest.setSystemTime(new Date('2026-12-17T15:00:00Z'));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', component: AuditLogPage }]),
      { provide: ToastService, useValue: { success: jest.fn(), danger: jest.fn() } },
      { provide: ContextStore, useValue: { branchId: signal(ALL_BRANCHES) } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url, AuditLogPage);
  return { harness, http: TestBed.inject(HttpTestingController) };
}
const log = (http: HttpTestingController) => http.expectOne((r) => r.url === '/api/v1/reports/audit/log');
const filters = (http: HttpTestingController) => http.expectOne((r) => r.url === '/api/v1/reports/audit/filters');

describe('AuditLogPage', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('lists the events and offers read only: no edit or delete control', async () => {
    const { harness, http } = await open('/?entity=Sale&action=sales.sale.created');
    const req = log(http);
    expect([req.request.params.get('entity'), req.request.params.get('action'), req.request.params.get('page')]).toEqual(['Sale', 'sales.sale.created', '1']);
    req.flush(list(1));
    filters(http).flush({ actions: ['sales.sale.created'], entities: ['Sale'], users: [{ id: 'u1', name: 'Ana' }] });
    harness.detectChanges();

    const page = text(harness.routeNativeElement);
    expect(page).toContain('sales.sale.created');
    expect(page).not.toMatch(/Eliminar|Editar|Borrar/);
  });

  it('paginates when there is more than one page', async () => {
    const { harness, http } = await open();
    log(http).flush(list(120));
    filters(http).flush({ actions: [], entities: [], users: [] });
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('rs-pagination')).not.toBeNull();
  });

  it('opens the drawer with the state before and after of a row', async () => {
    const { harness, http } = await open();
    log(http).flush(list(1));
    filters(http).flush({ actions: [], entities: [], users: [] });
    harness.detectChanges();

    (harness.routeNativeElement?.querySelector('rs-doc-table tbody tr, rs-doc-table [role=row]:not(:first-child)') as HTMLElement | null)?.click();
    const detail = http.expectOne('/api/v1/reports/audit/log/7');
    detail.flush({ id: '7', createdAt: '2026-12-10T16:00:00Z', user: 'Ana', action: 'sales.sale.created', entity: 'Sale', entityId: 's1', ip: null, userAgent: null, before: { status: 'A', passwordHash: '[REDACTED]' }, after: { status: 'B' } });
    harness.detectChanges();

    expect(text(harness.routeNativeElement?.querySelector('[data-testid=audit-before]'))).toContain('[REDACTED]');
    expect(text(harness.routeNativeElement?.querySelector('[data-testid=audit-after]'))).toContain('"status": "B"');
  });
});
