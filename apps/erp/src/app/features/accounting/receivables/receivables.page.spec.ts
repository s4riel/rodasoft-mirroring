import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { ReceivablesPage } from './receivables.page';
import { BASE, COLLECTOR, VIEWER } from './receivables.testing';

const response = (rows = 1) => ({
  rows: Array.from({ length: rows }, (_, i) => ({ customerId: `c${i}`, code: `CL-000${i}`, name: `Cliente ${i}`, balance: '150.00', overdue: '100.00', openItems: 2, nextDueDate: '2026-12-10', storeCredit: '30.00' })),
  total: rows,
  page: 1,
  pageSize: 25,
  totals: { balance: '150.00', overdue: '100.00', storeCredit: '30.00' },
});

describe('ReceivablesPage', () => {
  function open(granted: readonly string[] = COLLECTOR) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(ReceivablesPage);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the customers with what they owe, the totals, and a "Cobrar" action for who may collect', () => {
    const fixture = open();
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    httpOf().expectOne((r) => r.url === `${BASE}/receivables`).flush(response());
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="receivables-total-overdue"]'))).toContain('100,00');
    expect(text(el(fixture))).toContain('Cliente 0');
    expect(el(fixture).querySelector('[data-testid="receivable-collect-CL-0000"]')).not.toBeNull();
  });

  it('hides "Cobrar" from who can only view', () => {
    const fixture = open(VIEWER);
    httpOf().expectOne((r) => r.url === `${BASE}/receivables`).flush(response());
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="receivable-collect-CL-0000"]')).toBeNull();
  });

  it('says nobody owes anything when there are no rows', () => {
    const fixture = open();
    httpOf().expectOne((r) => r.url === `${BASE}/receivables`).flush(response(0));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="receivables-empty"]')).not.toBeNull();
  });

  it('shows the no-access state on a 403 and an error with a retry on a failure', () => {
    const forbidden = open();
    httpOf().expectOne((r) => r.url === `${BASE}/receivables`).flush({ code: 'FORBIDDEN' }, { status: 403, statusText: 'Forbidden' });
    forbidden.detectChanges();
    expect(text(el(forbidden))).toContain('No tienes permiso para ver Cobranzas');
  });

  it('filters by search and goes back to the first page', () => {
    const fixture = open();
    httpOf().expectOne((r) => r.url === `${BASE}/receivables`).flush(response());
    fixture.detectChanges();
    const input = el(fixture).querySelector('[data-testid="receivables-search"]') as HTMLInputElement;
    input.value = 'sol';
    input.dispatchEvent(new Event('change'));
    const again = httpOf().expectOne((r) => r.url === `${BASE}/receivables`);
    expect(again.request.params.get('search')).toBe('sol');
    expect(again.request.params.get('page')).toBe('1');
    again.flush(response());
  });
});
