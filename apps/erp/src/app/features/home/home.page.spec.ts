import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { DashboardHome, DashboardWidget, PendingTask } from '@rodasoft/domain';
import { ALL_BRANCHES } from '@rodasoft/ui';
import { AlertsStore } from '../../core/alerts.store';
import { AuthService } from '../../core/auth/auth.service';
import { ContextStore } from '../../core/context.store';
import { HomePage } from './home.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const URL = '/api/v1/dashboard/home';

const salesCards: DashboardWidget[] = [
  { key: 'sales-today', kind: 'kpi', label: 'Ventas de hoy', value: '1200.00', unit: 'BOB', previous: '1000.00', previousLabel: 'ayer', href: '/reports/sales' },
  { key: 'sales-count', kind: 'kpi', label: 'Nº de ventas', value: '8', unit: 'count', previous: '10', previousLabel: 'ayer', href: '/reports/sales' },
  {
    key: 'sales-last-14-days',
    kind: 'list',
    label: 'Ventas últimos 14 días',
    unit: 'BOB',
    href: '/reports/sales',
    series: Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${String(i + 4).padStart(2, '0')}`, value: String(i * 10) })),
  },
];
const home = (widgets: DashboardWidget[]): DashboardHome => ({ widgets, generatedAt: '2026-12-17T14:30:00Z' });

async function open(options: { permissions?: string[]; tasks?: PendingTask[]; alertsState?: 'ready' | 'loading' | 'error' } = {}) {
  const branchId = signal(ALL_BRANCHES);
  const tasks = signal<PendingTask[]>(options.tasks ?? []);
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', component: HomePage }]),
      { provide: AuthService, useValue: { user: signal({ name: 'Ana Pérez' }) } },
      {
        provide: ContextStore,
        useValue: { branchId, currentBranch: signal(null), company: signal({ tradeName: 'Rodalaser' }), context: signal({}), permissions: signal(new Set(options.permissions ?? ['sales.orders.manage'])) },
      },
      { provide: AlertsStore, useValue: { tasks, state: signal(options.alertsState ?? 'ready') } },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/', HomePage);
  return { harness, branchId, http: TestBed.inject(HttpTestingController) };
}

describe('HomePage (HU-BC-05)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('management sees the sales cards against yesterday, the tasks and the 14 days chart', async () => {
    const { harness, http } = await open({ tasks: [{ key: 'invoices-rejected', label: 'Facturas rechazadas por el SIAT', count: 3, severity: 'danger', href: '/invoicing' }] });
    http.expectOne(URL).flush(home(salesCards));
    harness.detectChanges();

    const page = text(harness.routeNativeElement);
    expect(page).toContain('Ana');
    expect(page).toContain('Ventas de hoy');
    expect(page).toContain('Bs 1.200,00');
    expect(page).toContain('+20,00 %');
    expect(page).toContain('vs. ayer');
    expect(page).toContain('-20,00 %'); // 8 sales against 10
    expect(page).toContain('Facturas rechazadas por el SIAT');
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-sales-today]')?.getAttribute('href')).toBe('/reports/sales');
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-trend] rs-line-chart')).not.toBeNull();
  });

  it('a cashier sees only their cash card: no sales chart', async () => {
    const { harness, http } = await open();
    http.expectOne(URL).flush(home([{ key: 'cash-open', kind: 'kpi', label: 'Mi caja abierta', value: '1', unit: 'count', href: '/sales/cash-register' }]));
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('Mi caja abierta');
    expect(harness.routeNativeElement?.querySelectorAll('[data-testid=home-cards] a')).toHaveLength(1);
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-trend]')).toBeNull();
  });

  it('warehouse sees the stock figure painted as a warning', async () => {
    const { harness, http } = await open({ permissions: ['inventory.products.view'] });
    http.expectOne(URL).flush(home([{ key: 'low-stock', kind: 'kpi', label: 'Productos bajo el mínimo', value: '12', unit: 'count', severity: 'warning', href: '/inventory/products' }]));
    harness.detectChanges();
    const card = harness.routeNativeElement?.querySelector('[data-testid=home-low-stock] rs-kpi-card');
    expect(card?.getAttribute('data-accent')).toBe('warning');
    expect(text(card)).toContain('12');
  });

  it('draws the out-of-stock card in the danger accent', async () => {
    const { harness, http } = await open({ permissions: ['inventory.products.view'] });
    http.expectOne(URL).flush(home([{ key: 'out-of-stock', kind: 'kpi', label: 'Productos agotados', value: '7', unit: 'count', severity: 'danger', href: '/inventory/products' }]));
    harness.detectChanges();
    const card = harness.routeNativeElement?.querySelector('[data-testid=home-out-of-stock] rs-kpi-card');
    expect(card?.getAttribute('data-accent')).toBe('danger');
    expect(text(card)).toContain('Productos agotados');
    expect(text(card)).toContain('7');
  });

  it('with nothing visible it says so and links to the modules the user can open', async () => {
    const { harness, http } = await open({ permissions: ['crm.customers.view'] });
    http.expectOne(URL).flush(home([]));
    harness.detectChanges();
    const note = harness.routeNativeElement?.querySelector('[data-testid=home-empty]');
    expect(note).not.toBeNull();
    const links = Array.from(note?.querySelectorAll('a') ?? []).map((a) => text(a));
    expect(links).toEqual(['CRM']);
  });

  it('offers the quick links also when the tasks could not be loaded', async () => {
    const { harness, http } = await open({ permissions: ['crm.customers.view'], alertsState: 'error' });
    http.expectOne(URL).flush(home([]));
    harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-empty]')).not.toBeNull();
  });

  it('says "Todo al día" when there are figures but no task', async () => {
    const { harness, http } = await open();
    http.expectOne(URL).flush(home(salesCards));
    harness.detectChanges();
    expect(text(harness.routeNativeElement?.querySelector('[data-testid=home-tasks]'))).toContain('Todo al día');
  });

  it('shows an error with a retry that asks again', async () => {
    const { harness, http } = await open();
    http.expectOne(URL).flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-error]')).not.toBeNull();
    (harness.routeNativeElement?.querySelector('[data-testid=home-retry]') as HTMLButtonElement).click();
    http.expectOne(URL).flush(home(salesCards));
    harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('[data-testid=home-error]')).toBeNull();
    expect(text(harness.routeNativeElement)).toContain('Ventas de hoy');
  });

  it('reloads for the branch that is picked', async () => {
    const { harness, branchId, http } = await open();
    http.expectOne(URL).flush(home(salesCards));
    branchId.set('b-1');
    harness.detectChanges();
    const request = http.expectOne((r) => r.url === URL);
    expect(request.request.params.get('branchId')).toBe('b-1');
    request.flush(home([]));
  });
});
