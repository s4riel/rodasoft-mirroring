import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { StatementsPage } from './statements.page';
import { BASE, banksResponse, MANAGER, statementRow } from './banks.testing';

describe('StatementsPage', () => {
  function open(rows = [statementRow()]) {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const fixture = TestBed.createComponent(StatementsPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse());
    httpOf().expectOne((r) => r.url === `${BASE}/bank-statements`).flush({ rows });
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('lists the statements with their balances and lines', () => {
    const content = text(open().nativeElement);
    expect(content).toContain('Diciembre 2026');
    expect(content).toContain('extracto-diciembre.csv');
    expect(content).toContain('1.200,00');
    expect(content).toContain('1.500,00');
  });

  it('removes a statement that has no matched line', () => {
    const fixture = open();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="statement-remove-s1"]')?.click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="statement-remove-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/bank-statements/s1`);
    expect(request.request.method).toBe('DELETE');
    request.flush(null);
    httpOf().expectOne((r) => r.url === `${BASE}/bank-statements`).flush({ rows: [] });
  });

  it('offers no removal for a statement with matched lines', () => {
    const fixture = open([statementRow({ matchedCount: 1 })]);
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="statement-remove-s1"]')).toBeNull();
  });
});
