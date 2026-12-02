import { TestBed } from '@angular/core/testing';
import { accountingProviders, account, answerInfo, CHART, http as httpOf, INFO, text, VIEWER } from '../accounting.testing';
import { AccountsPage } from './accounts.page';

describe('AccountsPage', () => {
  async function open(items = CHART, granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(AccountsPage);
    fixture.detectChanges();
    answerInfo(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts').flush(items);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const codes = (fixture: Awaited<ReturnType<typeof open>>) => Array.from(el(fixture).querySelectorAll('tbody tr td:first-child .content')).map((cell) => text(cell));
  afterEach(() => httpOf().verify());

  it('shows the roots open one level and the type, nature and imputable pills', async () => {
    const fixture = await open();
    expect(codes(fixture)).toEqual(['1', '1.1', '2']);
    const content = text(el(fixture));
    for (const header of ['Código', 'Nombre', 'Tipo', 'Naturaleza', 'Imputable', 'Estado']) expect(content).toContain(header);
    expect(content).toContain('Acumuladora');
    expect(content).toContain('Pasivo');
    expect(content).toContain('Acreedora');
  });

  it('warns when some accounts do not follow the configured code format', async () => {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(AccountsPage);
    fixture.detectChanges();
    answerInfo(httpOf(), { ...INFO, maskConflicts: 3 });
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts').flush(CHART);
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="mask-conflicts"]'))).toContain('3 cuentas no cumplen el formato de código configurado');
  });

  it('does not warn when the chart fits the mask', async () => {
    const fixture = await open();
    expect(el(fixture).querySelector('[data-testid="mask-conflicts"]')).toBeNull();
  });

  it('expands and collapses the whole tree', async () => {
    const fixture = await open();
    (el(fixture).querySelector('[data-testid="accounts-expand"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(codes(fixture)).toEqual(['1', '1.1', '1.1.1', '1.1.1.01', '2']);
    expect(text(el(fixture))).toContain('Imputable');
    (el(fixture).querySelector('[data-testid="accounts-collapse"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(codes(fixture)).toEqual(['1', '2']);
  });

  it('sends the filters to the API and opens every parent of what it finds', async () => {
    const fixture = await open();
    fixture.componentInstance['setStatus']('INACTIVE');
    const request = httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts');
    expect(request.request.params.get('status')).toBe('INACTIVE');
    request.flush([account(), account({ id: 'a11', code: '1.1', name: 'Activo corriente', level: 2, parentId: 'a1', matched: false })]);
    fixture.detectChanges();
    expect(codes(fixture)).toEqual(['1', '1.1']);
  });

  it('offers the row actions only to who manages the chart', async () => {
    const manager = await open();
    expect(el(manager).querySelectorAll('rs-row-action').length).toBeGreaterThan(0);
    expect(el(manager).querySelector('[data-testid="accounts-new"]')).not.toBeNull();
    TestBed.resetTestingModule();
    const viewer = await open(CHART, VIEWER);
    expect(el(viewer).querySelectorAll('rs-row-action')).toHaveLength(0);
    expect(el(viewer).querySelector('[data-testid="accounts-new"]')).toBeNull();
    expect(el(viewer).querySelector('[data-testid="accounts-export"]')).not.toBeNull();
  });

  it('builds the menu: sub-account only while there is a level left, delete only without entries or children', async () => {
    const fixture = await open();
    const page = fixture.componentInstance as unknown as { menuFor(item: ReturnType<typeof account>): { key: string }[] };
    const keys = (item: ReturnType<typeof account>) => page.menuFor(item).map((entry) => entry.key);
    expect(keys(account({ level: 1, childCount: 1 }))).toEqual(['add', 'edit', 'deactivate']);
    expect(keys(account({ level: 5, childCount: 0 }))).toEqual(['edit', 'deactivate', 'delete']);
    expect(keys(account({ status: 'INACTIVE', hasMovements: true, childCount: 0 }))).toEqual(['edit', 'activate']);
  });

  it('shows the empty state of a chart without accounts and the error state with a retry', async () => {
    const empty = await open([]);
    expect(text(el(empty))).toContain('Aún no hay cuentas');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(AccountsPage);
    fixture.detectChanges();
    answerInfo(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts').flush({ code: 'ERROR' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No pudimos cargar el plan de cuentas');
  });

  it('deactivates after a confirmation and reloads', async () => {
    const fixture = await open();
    const page = fixture.componentInstance as unknown as { onAction(item: ReturnType<typeof account>, key: string): void };
    page.onAction(CHART[0], 'deactivate');
    fixture.detectChanges();
    expect(text(document.body)).toContain('Desactivar cuenta');
    (document.querySelector('[data-testid="accounts-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/accounting/accounts/a1/deactivate').flush(account({ status: 'INACTIVE' }));
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts').flush(CHART);
  });
});
