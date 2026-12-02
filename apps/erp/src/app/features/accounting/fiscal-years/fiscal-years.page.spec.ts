import { TestBed } from '@angular/core/testing';
import type { AccountingPeriodItem, FiscalYearItem } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { FiscalYearsPage } from './fiscal-years.page';

const year = (over: Partial<FiscalYearItem> = {}): FiscalYearItem => ({
  id: 'y2026',
  year: 2026,
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  status: 'OPEN',
  closedAt: null,
  closedByName: null,
  ...over,
});
const period = (n: number, over: Partial<AccountingPeriodItem> = {}): AccountingPeriodItem => ({
  id: `p${n}`,
  period: `2026-${String(n).padStart(2, '0')}`,
  startDate: `2026-${String(n).padStart(2, '0')}-01`,
  endDate: `2026-${String(n).padStart(2, '0')}-28`,
  status: 'OPEN',
  closedAt: null,
  closedByName: null,
  reopenedAt: null,
  reopenedByName: null,
  reopenReason: null,
  ...over,
});

describe('FiscalYearsPage', () => {
  async function open(years: FiscalYearItem[], granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(FiscalYearsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/fiscal-years').flush(years);
    if (years.length) httpOf().expectOne(`/api/v1/accounting/fiscal-years/${years[0].id}/periods`).flush([period(1), period(2, { status: 'CLOSED', closedByName: 'Ana Contadora', closedAt: '2026-03-02T12:00:00.000Z' })]);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('lists the years and the periods of the open one, with who closed each', async () => {
    const fixture = await open([year()]);
    const content = text(el(fixture));
    expect(content).toContain('2026');
    expect(content).toContain('01/01/2026');
    expect(content).toContain('31/12/2026');
    expect(content).toContain('Períodos de la gestión 2026');
    expect(content).toContain('Enero 2026');
    expect(content).toContain('Cerrado');
    expect(content).toContain('Ana Contadora');
  });

  it('creates the next consecutive year only after the confirmation', async () => {
    const fixture = await open([year()]);
    (el(fixture).querySelector('[data-testid="years-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Se creará la gestión 2027 con sus 12 períodos mensuales abiertos.');
    (document.querySelector('[data-testid="years-create-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/accounting/fiscal-years');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ year: 2027 });
    request.flush(year({ id: 'y2027', year: 2027 }));
    httpOf().expectOne('/api/v1/accounting/fiscal-years').flush([year(), year({ id: 'y2027', year: 2027 })]);
    httpOf().expectOne('/api/v1/accounting/fiscal-years/y2027/periods').flush([period(1)]);
  });

  it('shows the refusal in Spanish when the year already exists', async () => {
    const fixture = await open([year()]);
    (el(fixture).querySelector('[data-testid="years-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="years-create-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/accounting/fiscal-years').flush({ code: 'FISCAL_YEAR_EXISTS', message: 'exists' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Esa gestión ya existe.');
  });

  it('hides "Nueva gestión" from who cannot manage the setup', async () => {
    const fixture = await open([year()], ['accounting.entries.view']);
    expect(el(fixture).querySelector('[data-testid="years-new"]')).toBeNull();
  });

  it('shows the empty state of a company without years', async () => {
    const fixture = await open([]);
    expect(text(el(fixture))).toContain('Aún no hay gestiones');
  });
});
