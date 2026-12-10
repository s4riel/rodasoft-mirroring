import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { legalBooks } from '../statements/statements.testing';
import { LegalBooksPage } from './legal-books.page';

const BASE = '/api/v1/accounting';
const FISCAL_YEARS = [{ id: 'fy1', year: 2026, startDate: '2000-01-01', endDate: '2099-12-31', status: 'OPEN', closedAt: null, closedByName: null }];

describe('LegalBooksPage (HU-CON-22)', () => {
  function open(response = legalBooks()) {
    TestBed.configureTestingModule({ providers: accountingProviders(['accounting.legalBooks.export']) });
    const fixture = TestBed.createComponent(LegalBooksPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fiscal-years`).flush(FISCAL_YEARS);
    const request = httpOf().expectOne((r) => r.url === `${BASE}/legal-books`);
    expect(request.request.params.get('fiscalYearId')).toBe('fy1');
    request.flush(response);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const byId = (fixture: { nativeElement: unknown }, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => httpOf().verify());

  it('shows the three books, the last export of each and the folio that follows', () => {
    const fixture = open();
    const content = text(el(fixture));
    for (const label of ['Libro Diario', 'Libro Mayor', 'Libro de Inventarios y Balances']) expect(content).toContain(label);
    expect(text(byId(fixture, 'legal-last-JOURNAL'))).toContain('folios 1 a 4');
    expect(text(byId(fixture, 'legal-last-LEDGER'))).toContain('Aún no se generó');
    expect((byId(fixture, 'legal-folio-JOURNAL') as HTMLInputElement).value).toBe('5');
    // the numbering continues from an earlier fiscal year
    expect(text(el(fixture))).toContain('Continúa del folio 4 de la gestión 2025');
    expect(text(el(fixture))).toContain('Primer libro: empieza en el folio 1');
    expect((byId(fixture, 'legal-folio-LEDGER') as HTMLInputElement).value).toBe('1');
  });

  it('generates the PDF from the typed folio and refreshes the history afterwards', () => {
    const fixture = open();
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    const folio = byId(fixture, 'legal-folio-LEDGER') as HTMLInputElement;
    folio.value = '12';
    folio.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (byId(fixture, 'legal-generate-LEDGER') as HTMLButtonElement).click();
    const file = httpOf().expectOne((r) => r.url === `${BASE}/legal-books/ledger/export`);
    expect(file.request.params.get('firstFolio')).toBe('12');
    expect(file.request.params.get('fiscalYearId')).toBe('fy1');
    file.flush(new Blob(['x']));
    // the page asks for the summary again: the next folio moved
    httpOf().expectOne((r) => r.url === `${BASE}/legal-books`).flush(legalBooks());
  });

  it('does not generate with a folio that is not a whole number from 1', () => {
    const fixture = open();
    const folio = byId(fixture, 'legal-folio-JOURNAL') as HTMLInputElement;
    for (const bad of ['0', '', '-3', '1.5']) {
      folio.value = bad;
      folio.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect((byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('does not offer a folio when the book used them all, and asks to type the one to restart from', () => {
    const base = legalBooks();
    const fixture = open(legalBooks({ books: base.books.map((summary) => (summary.book === 'JOURNAL' ? { ...summary, suggestedFirstFolio: null, continuesFrom: null } : summary)) }));
    const folio = byId(fixture, 'legal-folio-JOURNAL') as HTMLInputElement;
    expect(folio.value).toBe('');
    expect(text(el(fixture))).toContain('Llegó al último folio');
    expect((byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).disabled).toBe(true);
    folio.value = '1';
    folio.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect((byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).disabled).toBe(false);
    folio.value = '1000001';
    folio.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect((byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).disabled).toBe(true);
  });

  it('warns about the draft and about the signature data that is missing', () => {
    const fixture = open(legalBooks({ draft: true, missingSignatures: ['accounting.signatures.accountantName'] }));
    expect(text(byId(fixture, 'legal-draft'))).toContain('BORRADOR');
    expect(text(byId(fixture, 'legal-signatures'))).toContain('nombre del contador');
  });

  it('shows an error and lets the user try again when the file cannot be generated', () => {
    const fixture = open();
    (byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).click();
    httpOf().expectOne((r) => r.url === `${BASE}/legal-books/journal/export`).flush(new Blob(['{}']), { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(byId(fixture, 'legal-error')).not.toBeNull();
    expect((byId(fixture, 'legal-generate-JOURNAL') as HTMLButtonElement).disabled).toBe(false);
  });

  it('says there is no permission on a 403', () => {
    TestBed.configureTestingModule({ providers: accountingProviders([]) });
    const fixture = TestBed.createComponent(LegalBooksPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fiscal-years`).flush(FISCAL_YEARS);
    httpOf().expectOne((r) => r.url === `${BASE}/legal-books`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para generar los libros legales');
  });
});
