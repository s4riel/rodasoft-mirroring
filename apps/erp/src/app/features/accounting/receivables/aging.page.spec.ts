import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { AgingPage } from './aging.page';
import { BASE, VIEWER } from './receivables.testing';

const report = (rows = 1) => ({
  asOf: '2026-12-07',
  rows: Array.from({ length: rows }, () => ({ customerId: 'c1', code: 'CL-0001', name: 'Ferretería Sol', buckets: { CURRENT: '50.00', DAYS_1_30: '100.00', DAYS_31_60: '0.00', DAYS_61_90: '0.00', OVER_90: '0.00' }, total: '150.00' })),
  totals: { CURRENT: '50.00', DAYS_1_30: '100.00', DAYS_31_60: '0.00', DAYS_61_90: '0.00', OVER_90: '0.00', total: '150.00' },
});

describe('AgingPage', () => {
  function open(rows = 1) {
    TestBed.configureTestingModule({ providers: accountingProviders(VIEWER) });
    const fixture = TestBed.createComponent(AgingPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/receivables/aging`).flush(report(rows));
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows each customer by how late the debt is, with the totals', () => {
    const fixture = open();
    expect(text(el(fixture))).toContain('Ferretería Sol');
    expect(text(el(fixture).querySelector('[data-testid="aging-total"]'))).toBe('150,00');
    expect(text(el(fixture).querySelector('[data-testid="aging-total-DAYS_1_30"]'))).toBe('100,00');
  });

  it('says nobody owes anything when there are no rows', () => {
    const fixture = open(0);
    expect(el(fixture).querySelector('[data-testid="aging-empty"]')).not.toBeNull();
  });

  it('asks again for another day', () => {
    const fixture = open();
    const input = el(fixture).querySelector('[data-testid="aging-as-of"]') as HTMLInputElement;
    input.value = '2026-12-31';
    input.dispatchEvent(new Event('change'));
    const again = httpOf().expectOne((r) => r.url === `${BASE}/receivables/aging`);
    expect(again.request.params.get('asOf')).toBe('2026-12-31');
    again.flush(report());
  });
});
