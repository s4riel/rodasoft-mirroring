import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { detail } from '../vouchers/vouchers.testing';
import { ledgerResponse, ledgerRow, READER, REPORTS_ONLY } from './books.testing';
import { LedgerPage } from './ledger.page';

const BASE = '/api/v1/accounting';

describe('LedgerPage', () => {
  function open(query: Record<string, string> = { account: 'a1', from: '2026-01-01', to: '2026-12-31' }, granted: readonly string[] = READER) {
    TestBed.configureTestingModule({
      providers: [...accountingProviders(granted), provideRouter([]), { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: new Map(Object.entries(query)) as never } } }],
    });
    const fixture = TestBed.createComponent(LedgerPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/accounts`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/entries/parties`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/cost-centers`).flush([]);
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const ledgerCall = () => httpOf().expectOne((r) => r.url === `${BASE}/ledger`);
  afterEach(() => httpOf().verify());

  it('asks for an account and does not call the API until there is one', () => {
    const fixture = open({});
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="ledger-idle"]')).not.toBeNull();
    httpOf().expectNone((r) => r.url === `${BASE}/ledger`);
  });

  it('shows the skeleton while the ledger loads and asks with the account and the range of the URL', () => {
    const fixture = open();
    const call = ledgerCall();
    expect(call.request.params.get('accountId')).toBe('a1');
    expect(call.request.params.get('from')).toBe('2026-01-01');
    expect(call.request.params.get('to')).toBe('2026-12-31');
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    call.flush(ledgerResponse());
  });

  it('lists the opening balance, the movements with their balance, and the closing balance', () => {
    const fixture = open();
    ledgerCall().flush(ledgerResponse({ closingBalance: '-80.00', items: [ledgerRow({ balance: '-80.00' })] }));
    fixture.detectChanges();
    const content = text(el(fixture));
    expect(content).toContain('Saldo inicial');
    expect(content).toContain('1.000,00');
    expect(content).toContain('I-2026-0001');
    expect(content).toContain('Venta V-0012');
    expect(content).toContain('-80,00');
    expect(text(el(fixture).querySelector('[data-testid="ledger-closing"]'))).toBe('-80,00');
    expect(text(el(fixture).querySelector('[data-testid="ledger-debit"]'))).toBe('200,00');
  });

  it('says there are no movements in the range but keeps the opening balance', () => {
    const fixture = open();
    ledgerCall().flush(ledgerResponse({ items: [], total: 0, totals: { debit: '0.00', credit: '0.00' }, closingBalance: '1000.00' }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="ledger-empty"]')).not.toBeNull();
    expect(text(el(fixture))).toContain('Saldo inicial');
  });

  it('opens the voucher in a drawer with its origin, and "Ver comprobante" goes to its page', () => {
    const fixture = open();
    ledgerCall().flush(ledgerResponse());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="ledger-voucher-I-2026-0001"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/entries/e1`).flush(
      detail({ id: 'e1', origin: 'AUTOMATIC', number: 'I-2026-0001', source: { type: 'SALE', id: 's1', number: 'V-0012', route: '/sales/history/s1' } }),
    );
    fixture.detectChanges();
    const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(text(drawer)).toContain('Comprobante I-2026-0001');
    expect(text(drawer.querySelector('[data-testid="drawer-origin"]'))).toContain('Venta V-0012');
    expect(drawer.querySelector('[data-testid="drawer-source"]')?.getAttribute('href')).toBe('/sales/history/s1');
    expect(drawer.querySelector('[data-testid="drawer-open-entry"]')?.getAttribute('href')).toBe('/accounting/entries/e1');
  });

  it('does not offer the full voucher page to who cannot view entries', () => {
    const fixture = open(undefined, REPORTS_ONLY);
    ledgerCall().flush(ledgerResponse());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="ledger-voucher-I-2026-0001"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/entries/e1`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="drawer-forbidden"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="drawer-open-entry"]')).toBeNull();
  });

  it('retries the voucher when the drawer fails to load it', () => {
    const fixture = open();
    ledgerCall().flush(ledgerResponse());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="ledger-voucher-I-2026-0001"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/entries/e1`).flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    (document.querySelector('[data-testid="drawer-retry"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/entries/e1`).flush(detail({ id: 'e1', number: 'I-2026-0001' }));
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="drawer-error"]')).toBeNull();
    expect(text(document.querySelector('[role="dialog"]'))).toContain('Comprobante I-2026-0001');
  });

  it('asks for the chart of accounts again on "Reintentar" after it failed', () => {
    TestBed.configureTestingModule({
      providers: [
        ...accountingProviders(READER),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: new Map<string, string>() as never } } },
      ],
    });
    const fixture = TestBed.createComponent(LedgerPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/accounts`).flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    httpOf().expectOne((r) => r.url === `${BASE}/entries/parties`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/cost-centers`).flush([]);
    fixture.detectChanges();
    (Array.from(el(fixture).querySelectorAll('button')).find((b) => text(b) === 'Reintentar') as HTMLButtonElement).click();
    httpOf().expectOne((r) => r.url === `${BASE}/accounts`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/entries/parties`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/cost-centers`).flush([]);
  });

  it('asks for the file in the chosen format with the same filters', () => {
    const fixture = open();
    ledgerCall().flush(ledgerResponse());
    fixture.detectChanges();
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    (el(fixture).querySelector('[data-testid="ledger-export-pdf"]') as HTMLButtonElement).click();
    const call = httpOf().expectOne((r) => r.url === `${BASE}/ledger/export`);
    expect(call.request.params.get('format')).toBe('pdf');
    expect(call.request.params.get('accountId')).toBe('a1');
    expect(call.request.params.has('page')).toBe(false);
    call.flush(new Blob(['%PDF']));
  });

  it('shows the refusal and retries when the ledger does not load', () => {
    const fixture = open();
    ledgerCall().flush({ code: 'INTERNAL', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[role="alert"]')).not.toBeNull();
    (Array.from(el(fixture).querySelectorAll('button')).find((b) => text(b) === 'Reintentar') as HTMLButtonElement).click();
    ledgerCall().flush(ledgerResponse());
  });

  it('shows the no-permission state on a 403', () => {
    const fixture = open(undefined, []);
    ledgerCall().flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para ver el libro mayor');
  });

  it('hides the export buttons from who cannot view the reports', () => {
    const fixture = open(undefined, ['accounting.entries.view']);
    ledgerCall().flush(ledgerResponse());
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="ledger-export-xlsx"]')).toBeNull();
  });
});
