import type { Route } from '@angular/router';
import { routes } from './app.routes';

describe('ERP routes', () => {
  it('guards the shell with authGuard and exposes the access screens', () => {
    const shell = routes.find((r) => r.path === '' && r.children);
    expect(shell?.canActivate?.length).toBe(1);
    expect(routes.map((r) => r.path)).toEqual(
      expect.arrayContaining(['login', 'forgot-password', 'reset-password', 'auth/callback']),
    );
  });

  it('loads the sales section lazily, with its tabs behind permissions', async () => {
    const sales = routes.find((r) => r.path === '' && r.children)?.children?.find((c) => c.path === 'sales');
    expect(sales?.loadChildren).toBeDefined();
    const children = (await (sales?.loadChildren as () => Promise<Route[]>)()) as Route[];
    const tabs = children[0].children ?? [];
    // customers moved to the CRM (HU-CRM-01): the old Ventas address only redirects there
    expect(tabs.find((t) => t.path === 'customers')?.redirectTo).toBe('/crm/customers');
    const guarded = tabs.filter((t) => t.path && !t.redirectTo);
    expect(guarded.map((t) => t.path)).toEqual(['quotes', 'orders', 'history', 'returns', 'cash-register', 'prices', 'approvals']);
    expect(guarded.every((t) => t.canActivate?.length === 1)).toBe(true);
  });

  it('loads the CRM section lazily, with its five tabs behind permissions (HU-CRM-01…12)', async () => {
    const crm = routes.find((r) => r.path === '' && r.children)?.children?.find((c) => c.path === 'crm');
    expect(crm?.loadChildren).toBeDefined();
    const children = (await (crm?.loadChildren as () => Promise<Route[]>)()) as Route[];
    const tabs = (children[0].children ?? []).filter((t) => t.path);
    expect(tabs.map((t) => t.path)).toEqual(['customers', 'opportunities', 'follow-up', 'segments', 'credits']);
    expect(tabs.every((t) => t.canActivate?.length === 1)).toBe(true);
    // every tab is a real screen, not the placeholder
    expect(tabs.every((t) => t.children?.[0]?.loadComponent && !String(t.children[0].loadComponent).includes('module-placeholder'))).toBe(true);
    const followUp = tabs.find((t) => t.path === 'follow-up');
    expect(followUp?.children?.map((c) => c.path)).toEqual(['', 'overdue']);
  });

  it('builds the prices tab with its bulk update and the approvals tab with the inbox (HU-VEN-27, HU-VEN-29)', async () => {
    const sales = routes.find((r) => r.path === '' && r.children)?.children?.find((c) => c.path === 'sales');
    const children = (await (sales?.loadChildren as () => Promise<Route[]>)()) as Route[];
    const tabs = children[0].children ?? [];
    const prices = tabs.find((t) => t.path === 'prices');
    expect(prices?.children?.map((c) => c.path)).toEqual(['', 'bulk']);
    const approvals = tabs.find((t) => t.path === 'approvals');
    // a real screen, not the placeholder of the other tabs
    expect(approvals?.loadComponent).toBeDefined();
    expect(String(approvals?.loadComponent)).toContain('approvals-inbox.page');
  });

  it('routes the full-screen POS next to the shell, behind the session and its tab permission', () => {
    const pos = routes.find((r) => r.path === 'sales/pos');
    expect(pos?.loadComponent).toBeDefined();
    expect(pos?.canActivate?.length).toBe(2);
    // not inside the shell: no sidebar
    expect(routes.find((r) => r.path === '' && r.children)?.children?.some((c) => c.path === 'sales/pos')).toBe(false);
  });

  it('has one route per menu item', () => {
    const children = routes.find((r) => r.path === '' && r.children)?.children?.map((c) => c.path) ?? [];
    for (const p of ['', 'sales', 'invoicing', 'inventory', 'purchasing', 'crm', 'accounting', 'store', 'reports', 'settings']) {
      expect(children).toContain(p);
    }
  });
});
