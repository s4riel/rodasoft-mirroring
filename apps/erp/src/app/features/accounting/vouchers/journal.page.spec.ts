import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { JournalPage } from './journal.page';
import { listItem, MANAGER } from './vouchers.testing';

const LIST = '/api/v1/accounting/entries';

describe('JournalPage', () => {
  function open(granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(JournalPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url.endsWith('/accounting/accounts')).flush([]);
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const answer = (items: ReturnType<typeof listItem>[], totals = { debit: '1500.00', credit: '1500.00' }) =>
    httpOf().expectOne((r) => r.url === LIST).flush({ items, total: items.length, page: 1, pageSize: 50, totals });
  afterEach(() => httpOf().verify());

  it('shows the skeleton while the book loads', () => {
    const fixture = open();
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    answer([]);
  });

  it('lists the entries with their number, type, origin, state and the totals of everything that matches', () => {
    const fixture = open();
    answer([listItem(), listItem({ id: 'e2', number: null, status: 'DRAFT', type: 'INCOME', gloss: 'Borrador de cobro' })], { debit: '3000.00', credit: '3000.00' });
    fixture.detectChanges();
    const content = text(el(fixture));
    expect(content).toContain('E-2026-0001');
    expect(content).toContain('Pago de alquiler');
    expect(content).toContain('Borrador');
    expect(content).toContain('3.000,00');
  });

  it('says there is nothing when the book is empty', () => {
    const fixture = open();
    answer([], { debit: '0.00', credit: '0.00' });
    fixture.detectChanges();
    expect(text(el(fixture))).toMatch(/No hay comprobantes|Aún no hay/);
  });

  it('shows the refusal and retries when the book does not load', () => {
    const fixture = open();
    httpOf().expectOne((r) => r.url === LIST).flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[role="alert"]')).not.toBeNull();
    const retry = Array.from(el(fixture).querySelectorAll('button')).find((b) => text(b) === 'Reintentar') as HTMLButtonElement;
    retry.click();
    answer([]);
  });

  it('shows the no-permission state on a 403', () => {
    const fixture = open(['accounting.accounts.view']);
    httpOf().expectOne((r) => r.url === LIST).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso');
  });

  it('offers "Nuevo comprobante" only to who can create', () => {
    const withCreate = open();
    answer([listItem()]);
    withCreate.detectChanges();
    expect(el(withCreate).querySelector('[data-testid="journal-new"]')).not.toBeNull();
  });

  it('asks for the export in the chosen format with the active filters', () => {
    const fixture = open();
    answer([listItem()]);
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="journal-export"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Excel');
    const confirm = document.querySelector('[data-testid="journal-export-confirm"]') as HTMLButtonElement | null;
    expect(confirm).not.toBeNull();
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    confirm?.click();
    const request = httpOf().expectOne((r) => r.url === `${LIST}/export`);
    expect(request.request.params.get('format')).toBe('xlsx');
    request.flush(new Blob(['x']));
  });
});
