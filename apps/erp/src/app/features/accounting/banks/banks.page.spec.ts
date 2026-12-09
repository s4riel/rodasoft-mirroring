import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BanksPage } from './banks.page';
import { BASE, bank, banksResponse, MANAGER, VIEWER } from './banks.testing';

describe('BanksPage', () => {
  function open(items = [bank()], granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(BanksPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse(items));
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('lists the accounts with the book balance, the ledger account and the last month reconciled', () => {
    const content = text(el(open()));
    expect(content).toContain('Cuenta Unión');
    expect(content).toContain('Banco Unión');
    expect(content).toContain('Bs 1.500,00');
    expect(content).toContain('1.1.1.02 · Bancos moneda nacional');
    expect(content).toContain('Octubre 2026');
    expect(content).toContain('Recibe del punto de venta: QR');
  });

  it('warns that an account without a ledger account keeps its postings waiting', () => {
    const content = text(el(open([bank({ ledgerAccount: null })])));
    expect(content).toContain('sin asignar');
    expect(content).toContain('sus asientos esperan');
  });

  it('shows the empty state when there are no accounts', () => {
    const fixture = open([]);
    expect(el(fixture).querySelector('[data-testid="banks-empty"]')).not.toBeNull();
  });

  it('creates an account with the POS methods it receives', () => {
    const fixture = open([]);
    (el(fixture).querySelector('[data-testid="banks-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const type = (testid: string, value: string) => {
      const input = document.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('bank-name', 'Cuenta Mercantil');
    type('bank-bank-name', 'Banco Mercantil');
    type('bank-number', '2000456');
    fixture.detectChanges();
    (document.querySelector('[data-testid="bank-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/bank-accounts`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({ name: 'Cuenta Mercantil', bankName: 'Banco Mercantil', accountNumber: '2000456', currency: 'BOB', posMethods: [] });
    request.flush(bank({ id: 'b2', name: 'Cuenta Mercantil' }));
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse([bank({ id: 'b2', name: 'Cuenta Mercantil' })]));
  });

  it('shows the refusal in Spanish when the POS method is already taken', () => {
    const fixture = open([]);
    (el(fixture).querySelector('[data-testid="banks-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    for (const [testid, value] of [['bank-name', 'A'], ['bank-bank-name', 'B'], ['bank-number', '1']]) {
      const input = document.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    (document.querySelector('[data-testid="bank-save"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/bank-accounts`).flush({ code: 'POS_METHOD_TAKEN', message: 'taken' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.querySelector('[data-testid="bank-form-error"]'))).toContain('Otra cuenta bancaria ya recibe ese cobro');
  });

  it('deactivates an account', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="bank-deactivate-b1"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/bank-accounts/b1/deactivate`);
    expect(request.request.method).toBe('POST');
    request.flush(bank({ status: 'INACTIVE' }));
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse([bank({ status: 'INACTIVE' })]));
  });

  it('hides the write actions from someone who can only view', () => {
    const fixture = open([bank()], VIEWER);
    expect(el(fixture).querySelector('[data-testid="banks-new"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="bank-edit-b1"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="bank-open-b1"]')).not.toBeNull();
  });

  it('says so when the caller has no permission', () => {
    TestBed.configureTestingModule({ providers: accountingProviders([]) });
    const fixture = TestBed.createComponent(BanksPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para ver los bancos');
  });
});
