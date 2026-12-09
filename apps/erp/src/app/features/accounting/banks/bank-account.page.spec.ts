import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BankAccountPage } from './bank-account.page';
import { BASE, ledger, MANAGER } from './banks.testing';

describe('BankAccountPage', () => {
  function open(book = ledger()) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(MANAGER), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'b1' }) } } }] });
    const fixture = TestBed.createComponent(BankAccountPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts/b1/movements`).flush(book);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('shows the book of the account with the running balance and the entry that made each line', () => {
    const fixture = open();
    const content = text(fixture.nativeElement);
    expect(content).toContain('Cuenta Unión');
    expect(content).toContain('Saldo según libros');
    expect(content).toContain('Bs 1.500,00');
    expect(content).toContain('T-2026-0001');
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="bank-line-T-2026-0001"]')?.getAttribute('href')).toBe('/accounting/entries/e1');
  });

  it('warns about the lines of the ledger account that carry no bank account', () => {
    const fixture = open(ledger({ untaggedCount: 2 }));
    expect(text((fixture.nativeElement as HTMLElement).querySelector('[data-testid="bank-untagged"]'))).toContain('2 líneas de la cuenta contable no tienen cuenta bancaria');
  });

  it('shows the empty state when the account has no lines', () => {
    const fixture = open(ledger({ rows: [] }));
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="bank-book-empty"]')).not.toBeNull();
  });
});
