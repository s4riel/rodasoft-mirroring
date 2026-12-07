import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { fiscalYear, periods, READER, trialBalance } from './books.testing';
import { TrialBalancePage } from './trial-balance.page';

const BASE = '/api/v1/accounting';

describe('TrialBalancePage', () => {
  function open(granted: readonly string[] = READER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(TrialBalancePage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fiscal-years`).flush([fiscalYear({ startDate: '2000-01-01', endDate: '2099-12-31' })]);
    httpOf().expectOne(`${BASE}/fiscal-years/fy1/periods`).flush(periods());
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const call = () => httpOf().expectOne((r) => r.url === `${BASE}/trial-balance`);
  afterEach(() => httpOf().verify());

  it('asks for the whole fiscal year from its first month at the deepest level', () => {
    const fixture = open();
    const request = call();
    expect(request.request.params.get('fromPeriod')).toBe('2026-01');
    expect(request.request.params.get('level')).toBe('5');
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    request.flush(trialBalance());
  });

  it('shows the accounts as a tree with the totals and says "Cuadrado" in words when the books balance', () => {
    const fixture = open();
    call().flush(trialBalance());
    fixture.detectChanges();
    const content = text(el(fixture));
    expect(content).toContain('ACTIVO');
    expect(content).toContain('Caja');
    expect(text(el(fixture).querySelector('[data-testid="trial-total-debit"]'))).toBe('1.000,00');
    expect(text(el(fixture).querySelector('[data-testid="trial-balanced"]'))).toBe('Cuadrado');
  });

  it('says "Descuadrado" when they do not', () => {
    const fixture = open();
    call().flush(trialBalance({ balanced: false, totals: { debit: '1000.00', credit: '900.00', debtor: '1000.00', creditor: '900.00' } }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="trial-balanced"]'))).toBe('Descuadrado');
  });

  it('asks again with the level and with the accounts without movement when they change', () => {
    const fixture = open();
    call().flush(trialBalance());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="trial-without-movement"] input') as HTMLInputElement).click();
    const again = call();
    expect(again.request.params.get('withoutMovement')).toBe('true');
    again.flush(trialBalance());
  });

  it('opens the ledger of a postable account for the range of the report', () => {
    const fixture = open();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    call().flush(trialBalance());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="trial-account-1.1"]') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/accounting/ledger'], { queryParams: { account: 'a11', from: '2026-01-01', to: '2026-12-31' } });
    // an aggregate account is plain text
    expect(el(fixture).querySelector('[data-testid="trial-account-1"]')).toBeNull();
  });

  it('warns that the files are a draft while a month of the range is open', () => {
    const fixture = open();
    call().flush(trialBalance({ draft: true }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="trial-draft"]')).not.toBeNull();
  });

  it('says there are no movements when the range is empty', () => {
    const fixture = open();
    call().flush(trialBalance({ rows: [], totals: { debit: '0.00', credit: '0.00', debtor: '0.00', creditor: '0.00' } }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="trial-empty"]')).not.toBeNull();
  });

  it('shows the refusal and retries, and the no-permission state on a 403', () => {
    const fixture = open();
    call().flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[role="alert"]')).not.toBeNull();
    (Array.from(el(fixture).querySelectorAll('button')).find((b) => text(b) === 'Reintentar') as HTMLButtonElement).click();
    call().flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para ver Sumas y saldos');
  });

  it('asks for the file with the filters of the screen', () => {
    const fixture = open();
    call().flush(trialBalance());
    fixture.detectChanges();
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    (el(fixture).querySelector('[data-testid="trial-export-xlsx"]') as HTMLButtonElement).click();
    const file = httpOf().expectOne((r) => r.url === `${BASE}/trial-balance/export`);
    expect(file.request.params.get('format')).toBe('xlsx');
    expect(file.request.params.get('level')).toBe('5');
    file.flush(new Blob(['x']));
  });
});
