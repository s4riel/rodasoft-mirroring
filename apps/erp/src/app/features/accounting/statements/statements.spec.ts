import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BalanceSheetView } from './balance-sheet.view';
import { CashFlowView } from './cash-flow.view';
import { EquityChangesView } from './equity-changes.view';
import { IncomeStatementView } from './income-statement.view';
import { StatementsPage } from './statements.page';
import { balanceSheet, cashFlow, equityChanges, incomeStatement, REPORTS } from './statements.testing';

const BASE = '/api/v1/accounting';
const url = (path: string) => (r: { url: string }) => r.url === `${BASE}/${path}`;
const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
const byId = (fixture: { nativeElement: unknown }, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

function stubDownload() {
  URL.createObjectURL = jest.fn(() => 'blob:x');
  URL.revokeObjectURL = jest.fn();
}

describe('BalanceSheetView (HU-CON-19)', () => {
  function open() {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(BalanceSheetView);
    fixture.detectChanges();
    return fixture;
  }
  const call = () => httpOf().expectOne(url('statements/balance-sheet'));
  afterEach(() => httpOf().verify());

  it('asks for the deepest level with the comparative on, and shows a loading state first', () => {
    const fixture = open();
    const request = call();
    expect(request.request.params.get('level')).toBe('5');
    expect(request.request.params.get('compare')).toBe('true');
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    request.flush(balanceSheet());
  });

  it('shows the sheet, the computed result of the year and says "Cuadrado" when it balances', () => {
    const fixture = open();
    call().flush(balanceSheet());
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Resultado de la gestión (calculado)');
    expect(text(byId(fixture, 'balance-total-assets'))).toBe('1.500,00');
    expect(text(byId(fixture, 'balance-result-of-year'))).toBe('500,00');
    expect(text(byId(fixture, 'balance-balanced'))).toBe('Cuadrado');
  });

  it('says "Descuadrado" when assets differ from liabilities plus equity', () => {
    const fixture = open();
    call().flush(balanceSheet({ balanced: false }));
    fixture.detectChanges();
    expect(text(byId(fixture, 'balance-balanced'))).toBe('Descuadrado');
  });

  it('asks again without the comparative columns when it is switched off', () => {
    const fixture = open();
    call().flush(balanceSheet());
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Variación');
    (byId(fixture, 'balance-compare')?.querySelector('input') as HTMLInputElement).click();
    const again = call();
    expect(again.request.params.has('compare')).toBe(false);
    again.flush(balanceSheet({ previousDate: null }));
    fixture.detectChanges();
    expect(text(el(fixture))).not.toContain('Variación');
  });

  it('opens the ledger of an account from the start of the fiscal year to the date, and not for a computed line', () => {
    const fixture = open();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    call().flush(balanceSheet());
    fixture.detectChanges();
    (byId(fixture, 'balance-account-1.1.1.01') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/accounting/ledger'], { queryParams: { account: 'a111', from: '2026-01-01', to: '2026-12-31' } });
    // the computed line has no ledger to open: 3 accounts out of 4 rows
    expect(el(fixture).querySelectorAll('button.link-button').length).toBe(3);
  });

  it('warns that the files are a draft while a month up to the date is open', () => {
    const fixture = open();
    call().flush(balanceSheet({ draft: true }));
    fixture.detectChanges();
    expect(byId(fixture, 'balance-draft')).not.toBeNull();
  });

  it('shows the refusal, retries, and says there is no permission on a 403', () => {
    const fixture = open();
    call().flush({ code: 'STATEMENT_DATE_OUT_OF_BOOKS', message: 'x' }, { status: 422, statusText: 'Unprocessable' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('La fecha no está dentro de ninguna gestión');
    (Array.from(el(fixture).querySelectorAll('button')).find((b) => text(b) === 'Reintentar') as HTMLButtonElement).click();
    call().flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para ver el Balance General');
  });

  it('asks for the file with the filters of the screen', () => {
    const fixture = open();
    call().flush(balanceSheet());
    fixture.detectChanges();
    stubDownload();
    (byId(fixture, 'balance-export-pdf') as HTMLButtonElement).click();
    const file = httpOf().expectOne(url('statements/balance-sheet/export'));
    expect(file.request.params.get('format')).toBe('pdf');
    expect(file.request.params.get('date')).toBe('2026-12-31');
    file.flush(new Blob(['x']));
  });
});

describe('IncomeStatementView (HU-CON-20)', () => {
  function open() {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(IncomeStatementView);
    fixture.detectChanges();
    httpOf().expectOne(url('cost-centers')).flush([{ id: 'cc1', code: 'SCZ', name: 'Santa Cruz', isActive: true }]);
    return fixture;
  }
  const call = () => httpOf().expectOne(url('statements/income-statement'));
  afterEach(() => httpOf().verify());

  it('shows the blocks, the subtotals and the net result', () => {
    const fixture = open();
    call().flush(incomeStatement());
    fixture.detectChanges();
    const content = text(el(fixture));
    for (const label of ['Ventas', 'Gastos operativos', 'Utilidad bruta', 'Resultado operativo', 'Resultado neto']) expect(content).toContain(label);
    expect(text(byId(fixture, 'income-net-result'))).toBe('500,00');
  });

  it('lists the accounts without a section so the accountant assigns them', () => {
    const fixture = open();
    call().flush(incomeStatement({ unclassified: [{ code: '5.9.9.01', name: 'Varios' }] }));
    fixture.detectChanges();
    expect(text(byId(fixture, 'income-unclassified'))).toContain('5.9.9.01 Varios');
  });

  it('filters by cost center and tells what the lines without one add up to', () => {
    const fixture = open();
    call().flush(incomeStatement());
    fixture.detectChanges();
    expect(byId(fixture, 'income-untagged')).toBeNull();
    const select = el(fixture).querySelector('#income-center') as HTMLElement;
    select.click();
    fixture.detectChanges();
    (Array.from(document.querySelectorAll('[role="option"]')).find((o) => text(o).includes('Santa Cruz')) as HTMLElement).click();
    const again = call();
    expect(again.request.params.get('costCenterId')).toBe('cc1');
    again.flush(incomeStatement({ costCenter: { id: 'cc1', code: 'SCZ', name: 'Santa Cruz' }, untaggedResult: '120.00' }));
    fixture.detectChanges();
    expect(text(byId(fixture, 'income-untagged'))).toContain('120,00');
  });

  it('opens the ledger of an account for the range of the statement', () => {
    const fixture = open();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    call().flush(incomeStatement());
    fixture.detectChanges();
    (byId(fixture, 'income-account-4.1.1.01') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/accounting/ledger'], { queryParams: { account: 'i1', from: '2026-01-01', to: '2026-12-31' } });
  });

  it('says there are no movements when the statement is empty', () => {
    const fixture = open();
    call().flush(
      incomeStatement({
        sections: [],
        subtotals: {
          netSales: { current: '0.00', previous: null, variation: null, variationPct: null },
          grossProfit: { current: '0.00', previous: null, variation: null, variationPct: null },
          operatingResult: { current: '0.00', previous: null, variation: null, variationPct: null },
          resultBeforeTax: { current: '0.00', previous: null, variation: null, variationPct: null },
          netResult: { current: '0.00', previous: null, variation: null, variationPct: null },
        },
      }),
    );
    fixture.detectChanges();
    expect(byId(fixture, 'income-empty')).not.toBeNull();
  });
});

describe('EquityChangesView and CashFlowView (HU-CON-21)', () => {
  afterEach(() => httpOf().verify());

  it('shows the equity matrix with its closing row and whether it matches the balance sheet', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(EquityChangesView);
    fixture.componentRef.setInput('fiscalYearId', 'fy1');
    fixture.detectChanges();
    const request = httpOf().expectOne(url('statements/equity-changes'));
    expect(request.request.params.get('fiscalYearId')).toBe('fy1');
    request.flush(equityChanges());
    fixture.detectChanges();
    const content = text(el(fixture));
    for (const label of ['Saldo inicial', 'Saldo final', '3.1.1 Capital social', '1.500,00']) expect(content).toContain(label);
    expect(text(byId(fixture, 'equity-balanced'))).toBe('Coincide con el Balance General');
  });

  it('asks again when the fiscal year changes', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(EquityChangesView);
    fixture.componentRef.setInput('fiscalYearId', 'fy1');
    fixture.detectChanges();
    httpOf().expectOne(url('statements/equity-changes')).flush(equityChanges());
    fixture.componentRef.setInput('fiscalYearId', 'fy2');
    fixture.detectChanges();
    const again = httpOf().expectOne(url('statements/equity-changes'));
    expect(again.request.params.get('fiscalYearId')).toBe('fy2');
    again.flush(equityChanges({ fiscalYear: 2025 }));
  });

  it('shows the three activities, the net change and the check against the cash accounts', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(CashFlowView);
    fixture.detectChanges();
    httpOf().expectOne(url('statements/cash-flow')).flush(cashFlow());
    fixture.detectChanges();
    const content = text(el(fixture));
    for (const label of ['Actividades de inversión', 'Actividades de financiamiento', 'Variación neta del efectivo', 'Cuentas por cobrar']) expect(content).toContain(label);
    expect(text(byId(fixture, 'cash-start'))).toBe('1.000,00');
    expect(text(byId(fixture, 'cash-end'))).toBe('1.500,00');
    expect(text(byId(fixture, 'cash-difference'))).toBe('0,00');
    expect(text(byId(fixture, 'cash-balanced'))).toBe('Cuadrado');
  });

  it('says "Descuadrado" and lists the accounts without a flow class when the check fails', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(CashFlowView);
    fixture.detectChanges();
    httpOf().expectOne(url('statements/cash-flow')).flush(cashFlow({ difference: '15.00', unclassified: [{ code: '1.2.9.01', name: 'Anticipos' }] }));
    fixture.detectChanges();
    expect(text(byId(fixture, 'cash-balanced'))).toBe('Descuadrado');
    expect(text(byId(fixture, 'cash-unclassified'))).toContain('1.2.9.01 Anticipos');
  });
});

describe('StatementsPage', () => {
  afterEach(() => httpOf().verify());

  it('opens on the balance sheet and loads the equity statement for the current fiscal year on its tab', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(REPORTS) });
    const fixture = TestBed.createComponent(StatementsPage);
    fixture.detectChanges();
    httpOf().expectOne(url('fiscal-years')).flush([{ id: 'fy1', year: 2026, startDate: '2000-01-01', endDate: '2099-12-31', status: 'OPEN', closedAt: null, closedByName: null }]);
    httpOf().expectOne(url('statements/balance-sheet')).flush(balanceSheet());
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Estados financieros');
    const tab = Array.from(el(fixture).querySelectorAll('[role="tab"]')).find((t) => text(t) === 'Evolución del Patrimonio') as HTMLElement;
    tab.click();
    fixture.detectChanges();
    const request = httpOf().expectOne(url('statements/equity-changes'));
    expect(request.request.params.get('fiscalYearId')).toBe('fy1');
    request.flush(equityChanges());
  });
});
