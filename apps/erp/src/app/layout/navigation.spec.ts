import { navItemVisible } from './navigation';

describe('navItemVisible · Reportes', () => {
  it('shows with any reports permission', () => {
    for (const key of ['sales', 'inventory', 'purchasing', 'finance', 'fiscal']) expect(navItemVisible('reports', new Set([`reports.${key}.view`]))).toBe(true);
  });

  it('shows with the audit permission alone', () => {
    expect(navItemVisible('reports', new Set(['audit.view']))).toBe(true);
  });

  it('hides without either, and keeps the other items on their own prefix', () => {
    expect(navItemVisible('reports', new Set(['accounting.reports.view', 'sales.pos.use']))).toBe(false);
    expect(navItemVisible('sales', new Set(['sales.pos.use']))).toBe(true);
    expect(navItemVisible('accounting', new Set(['audit.view']))).toBe(false);
  });

  it('shows everything before the context loads and always shows Inicio', () => {
    expect(navItemVisible('reports', null)).toBe(true);
    expect(navItemVisible('home', new Set())).toBe(true);
  });
});
