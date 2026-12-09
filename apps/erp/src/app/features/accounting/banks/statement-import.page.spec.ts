import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { StatementImportPage } from './statement-import.page';
import { BASE, bank, banksResponse, MANAGER, preview } from './banks.testing';

describe('StatementImportPage', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(StatementImportPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse([bank()]));
    // a single account is picked by itself and its template is read
    httpOf().expectOne(`${BASE}/bank-accounts/b1/statement-template`).flush({ template: null });
    fixture.detectChanges();
    return { fixture, navigate, page: fixture.componentInstance as unknown as { onFiles(files: File[]): void } };
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>['fixture']) => fixture.nativeElement as HTMLElement;
  const click = (fixture: Awaited<ReturnType<typeof open>>['fixture'], testid: string) => {
    (el(fixture).querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
  };
  const csv = () => new File(['Fecha,Descripción,Importe\n05/12/2026,Depósito,300,00'], 'extracto.csv', { type: 'text/csv' });
  afterEach(() => httpOf().verify());

  it('rejects a file that is neither CSV nor Excel', async () => {
    const { fixture, page } = await open();
    page.onFiles([new File(['x'], 'extracto.pdf')]);
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Solo se aceptan archivos Excel (.xlsx) o CSV.');
    expect(el(fixture).querySelector<HTMLButtonElement>('[data-testid="import-review"]')?.disabled).toBe(true);
  });

  it('reviews the file, skips the duplicates and imports once the balances match', async () => {
    const { fixture, page, navigate } = await open();
    page.onFiles([csv()]);
    fixture.detectChanges();
    click(fixture, 'import-review');
    const review = httpOf().expectOne(`${BASE}/bank-statements/preview`);
    expect(review.request.body instanceof FormData).toBe(true);
    expect((review.request.body as FormData).get('bankAccountId')).toBe('b1');
    review.flush(preview());
    fixture.detectChanges();
    const content = text(el(fixture));
    expect(content).toContain('Líneas nuevas');
    expect(content).toContain('Ya importada');
    expect(content).toContain('Diciembre 2026');
    expect(el(fixture).querySelector('[data-testid="import-balanced"]')).not.toBeNull();
    click(fixture, 'import-commit');
    const commit = httpOf().expectOne(`${BASE}/bank-statements`);
    expect((commit.request.body as FormData).get('openingBalance')).toBe('1200.00');
    expect((commit.request.body as FormData).get('closingBalance')).toBe('1500.00');
    commit.flush({ id: 's1', period: '2026-12', lineCount: 1, lines: [] });
    // the mapping is remembered for the account
    expect(httpOf().expectOne(`${BASE}/bank-accounts/b1/statement-template`).request.method).toBe('PUT');
    expect(navigate).toHaveBeenCalled();
  });

  it('needs the user to confirm an import whose balances do not match', async () => {
    const { fixture, page } = await open();
    page.onFiles([csv()]);
    fixture.detectChanges();
    click(fixture, 'import-review');
    httpOf().expectOne(`${BASE}/bank-statements/preview`).flush(preview({ balanceCheck: { ok: false, expectedClosing: '1500.00', difference: '10.00' } }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="import-unbalanced"]')).not.toBeNull();
    expect(el(fixture).querySelector<HTMLButtonElement>('[data-testid="import-commit"]')?.disabled).toBe(true);
  });

  it('lists the rows that cannot be read and does not allow the import', async () => {
    const { fixture, page } = await open();
    page.onFiles([csv()]);
    fixture.detectChanges();
    click(fixture, 'import-review');
    httpOf().expectOne(`${BASE}/bank-statements/preview`).flush(preview({ errors: [{ row: 4, code: 'DATE_INVALID' }], balanceCheck: null }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('La fecha no se entiende con el formato elegido.');
    expect(el(fixture).querySelector<HTMLButtonElement>('[data-testid="import-commit"]')?.disabled).toBe(true);
  });

  it('shows the Spanish refusal of the API', async () => {
    const { fixture, page } = await open();
    page.onFiles([csv()]);
    fixture.detectChanges();
    click(fixture, 'import-review');
    httpOf().expectOne(`${BASE}/bank-statements/preview`).flush({ code: 'TEMPLATE_INVALID', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="import-error"]'))).toContain('Las columnas indicadas no son válidas.');
  });
});
