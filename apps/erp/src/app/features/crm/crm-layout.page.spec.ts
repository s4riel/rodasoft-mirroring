import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ContextStore } from '../../core/context.store';
import { CrmPendingBadgeService } from './activities/crm-pending-badge.service';
import { CrmLayoutPage } from './crm-layout.page';
import { canSeeCrmTab, CRM_TABS } from './crm-tabs';
import { crmProviders, text } from './crm.testing';

describe('CrmLayoutPage', () => {
  async function open(granted: readonly string[], pending = 0) {
    const permissions = new Set(granted);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'crm', component: CrmLayoutPage }]),
        ...crmProviders(granted),
        { provide: ContextStore, useValue: { context: signal({ id: 'x' }), can: (permission: string) => permissions.has(permission) } },
        { provide: CrmPendingBadgeService, useValue: { count: signal(pending ? { overdue: pending, today: 0, total: pending } : null) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm', CrmLayoutPage);
    harness.detectChanges();
    return harness;
  }

  it('shows the five tabs to Management', async () => {
    const h = await open(['crm.customers.view', 'crm.customers.manage', 'crm.opportunities.view', 'crm.activities.manage', 'crm.segments.manage']);
    const content = text(h.routeNativeElement);
    for (const label of ['Clientes', 'Oportunidades', 'Seguimiento', 'Segmentos', 'Créditos']) expect(content).toContain(label);
  });

  it('shows a seller only what their permissions allow', async () => {
    const h = await open(['crm.customers.view', 'crm.opportunities.manage', 'crm.activities.manage']);
    const content = text(h.routeNativeElement);
    expect(content).toContain('Clientes');
    expect(content).toContain('Oportunidades');
    expect(content).toContain('Seguimiento');
    expect(content).not.toContain('Segmentos');
  });

  it('carries the count of what is due on the "Seguimiento" tab', async () => {
    const h = await open(['crm.activities.manage'], 3);
    expect(text(h.routeNativeElement)).toContain('Seguimiento3');
  });

  it('says there is no access when the role holds no CRM permission', async () => {
    const h = await open(['sales.pos.use']);
    expect(text(h.routeNativeElement)).toContain('Sin acceso al CRM');
  });

  it('a tab belongs to whoever holds at least one of its permissions', () => {
    const customers = CRM_TABS.find((tab) => tab.key === 'customers');
    expect(canSeeCrmTab(customers!, (permission) => permission === 'crm.customers.view')).toBe(true);
    expect(canSeeCrmTab(customers!, () => false)).toBe(false);
  });
});
