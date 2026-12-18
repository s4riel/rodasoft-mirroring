import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Route } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { ReportsLayoutPage } from './reports-layout.page';
import { reportsHomeGuard, requiresReportsArea } from './reports-permission.guard';
import { canSeeReportsArea, REPORTS_AREAS, reportsNavGroups } from './reports-tabs';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const toast = { warning: jest.fn() };

function setup(granted: readonly string[], loaded = true) {
  const permissions = new Set(granted);
  const routes: Route[] = [
    { path: '', pathMatch: 'full', component: ReportsLayoutPage, children: [] },
    {
      path: 'reports',
      component: ReportsLayoutPage,
      children: [
        { path: '', pathMatch: 'full', canActivate: [reportsHomeGuard], children: [] },
        ...REPORTS_AREAS.map((area) => ({ path: area.path, canActivate: [requiresReportsArea(area)], children: [] }) satisfies Route),
      ],
    },
  ];
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      { provide: RS_PERMISSIONS, useValue: signal(permissions) },
      { provide: ToastService, useValue: toast },
      {
        provide: ContextStore,
        useValue: { context: signal(loaded ? { id: 'x' } : null), permissions: signal(permissions), can: (p: string) => permissions.has(p) },
      },
    ],
  });
  return RouterTestingHarness.create();
}

describe('Reports section', () => {
  beforeEach(() => toast.warning.mockClear());

  it('lists in the sidebar only the areas the user may see, with their reports', () => {
    const can = (p: string) => ['reports.sales.view', 'audit.view'].includes(p);
    const groups = reportsNavGroups(can);
    expect(groups.map((g) => g.label)).toEqual(['Ventas', 'Auditoría']);
    expect(groups[0].items.map((i) => i.route)).toContain('/reports/sales/summary');
    expect(groups[1].items).toEqual([expect.objectContaining({ label: 'Bitácora de auditoría', route: '/reports/audit' })]);
  });

  it('says there is no access when the role holds no reports permission', async () => {
    const harness = await setup(['sales.pos.use']);
    await harness.navigateByUrl('/', ReportsLayoutPage);
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('Sin acceso a Reportes');
  });

  it('opens the first allowed area from /reports', async () => {
    const harness = await setup(['reports.finance.view', 'reports.fiscal.view']);
    await harness.navigateByUrl('/reports');
    expect(TestBed.inject(Router).url).toBe('/reports/finance');
  });

  it('sends the user home, with a toast, from an area they cannot see', async () => {
    const harness = await setup(['reports.sales.view']);
    await harness.navigateByUrl('/reports/finance');
    expect(TestBed.inject(Router).url).toBe('/');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('No tienes permiso'));
  });

  it('goes home from /reports when the role sees no area', async () => {
    const harness = await setup(['inventory.products.view']);
    await harness.navigateByUrl('/reports');
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('lets the route through before the context loads', async () => {
    const harness = await setup([], false);
    await harness.navigateByUrl('/reports/sales');
    expect(TestBed.inject(Router).url).toBe('/reports/sales');
  });

  it('decides each area by its permission, the audit one by audit.view', () => {
    const area = (key: string) => REPORTS_AREAS.find((a) => a.key === key) as (typeof REPORTS_AREAS)[number];
    expect(canSeeReportsArea(area('fiscal'), (p) => p === 'reports.fiscal.view')).toBe(true);
    expect(canSeeReportsArea(area('fiscal'), (p) => p === 'reports.sales.view')).toBe(false);
    expect(canSeeReportsArea(area('audit'), (p) => p === 'audit.view')).toBe(true);
  });
});
