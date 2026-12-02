import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AccountMappingGroupItem, CostCenterItem } from '@rodasoft/domain';
import { account, accountingProviders, http as httpOf, text } from '../accounting.testing';
import { CostCentersSection } from './cost-centers.section';
import { ExchangeRatesSection } from './exchange-rates.section';
import { MappingsSection } from './mappings.section';

const GROUPS: AccountMappingGroupItem[] = [
  {
    group: 'SALES',
    label: 'Ventas',
    items: [
      { role: 'sales.revenue', group: 'SALES', label: 'Ventas de mercaderías', accountId: 'a4', accountCode: '4.1.1.01', accountName: 'Ventas' },
      { role: 'sales.services', group: 'SALES', label: 'Ventas de servicios', accountId: null, accountCode: null, accountName: null },
    ],
  },
];

describe('MappingsSection', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(MappingsSection);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts').flush([account({ id: 'a4', code: '4.1.1.01', name: 'Ventas', isPostable: true }), account({ id: 'a5', code: '4.1.2.01', name: 'Servicios', isPostable: true })]);
    httpOf().expectOne('/api/v1/accounting/mappings').flush(GROUPS);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('groups the roles, shows "Sin cuenta" for a missing one and warns about it', async () => {
    const fixture = await open();
    const content = text(fixture.nativeElement);
    expect(content).toContain('Ventas de mercaderías');
    expect(content).toContain('Configurada');
    expect(content).toContain('Sin cuenta');
    expect(content).toContain('Una operación no tiene cuenta');
  });

  it('saves the chosen account of a role on its own', async () => {
    const fixture = await open();
    const page = fixture.componentInstance as unknown as { onPick(item: AccountMappingGroupItem['items'][number], id: string | null): void };
    page.onPick(GROUPS[0].items[1], 'a5');
    const request = httpOf().expectOne('/api/v1/accounting/mappings/sales.services');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ accountId: 'a5' });
    request.flush({ ...GROUPS[0].items[1], accountId: 'a5', accountCode: '4.1.2.01', accountName: 'Servicios' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).not.toContain('Una operación no tiene cuenta');
  });
});

describe('CostCentersSection', () => {
  const center = (over: Partial<CostCenterItem> = {}): CostCenterItem => ({ id: 'c1', code: 'CC-01', name: 'Sucursal central', branchId: 'b1', branchName: 'Central', status: 'ACTIVE', updatedAt: '2026-12-01T10:00:00.000Z', ...over });
  async function open(items: CostCenterItem[]) {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(CostCentersSection);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/cost-centers').flush(items);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('lists the cost centers with their branch', async () => {
    const fixture = await open([center(), center({ id: 'c2', code: 'CC-90', name: 'Proyectos', branchId: null, branchName: null })]);
    const content = text(fixture.nativeElement);
    expect(content).toContain('CC-01');
    expect(content).toContain('Central');
    expect(content).toContain('Proyectos');
  });

  it('offers delete only for a cost center that is not a branch\'s', async () => {
    const fixture = await open([center()]);
    const page = fixture.componentInstance as unknown as { menuFor(item: CostCenterItem): { key: string }[] };
    expect(page.menuFor(center()).map((entry) => entry.key)).toEqual(['edit', 'deactivate']);
    expect(page.menuFor(center({ branchId: null })).map((entry) => entry.key)).toEqual(['edit', 'deactivate', 'delete']);
  });

  it('creates one and shows a taken code in Spanish', async () => {
    const fixture = await open([]);
    (fixture.nativeElement.querySelector('[data-testid="cost-centers-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const type = (id: string, value: string) => {
      const input = document.querySelector(id) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    (document.querySelector('[data-testid="cost-center-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Escribe el código del centro de costo.');
    type('#cost-center-code', 'CC-90');
    type('#cost-center-name', 'Proyectos');
    (document.querySelector('[data-testid="cost-center-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/accounting/cost-centers');
    expect(request.request.body).toEqual({ code: 'CC-90', name: 'Proyectos' });
    request.flush({ code: 'COST_CENTER_CODE_TAKEN', message: 'taken' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Ya existe otro centro de costo con este código.');
  });
});

describe('ExchangeRatesSection', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(ExchangeRatesSection);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/exchange-rates').flush([{ date: '2026-12-01', currency: 'USD', rate: '6.9600', createdByName: 'Ana Contadora' }]);
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/exchange-rates/effective').flush({ date: '2026-12-02', currency: 'USD', rate: '6.9600', rateDate: '2026-12-01', source: 'RATE' });
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('shows the rate in force today and the registered ones', async () => {
    const fixture = await open();
    const content = text(fixture.nativeElement);
    expect(content).toContain('Bs 6,9600');
    expect(content).toContain('Del 01/12/2026');
    expect(content).toContain('Ana Contadora');
  });

  it('registers a rate with a dot decimal and refuses an empty one', async () => {
    const fixture = await open();
    (fixture.nativeElement.querySelector('[data-testid="rates-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="rate-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Escribe un tipo de cambio mayor que cero.');
    const input = document.querySelector('#rate-value') as HTMLInputElement;
    input.value = '6,9700';
    input.dispatchEvent(new Event('input'));
    (document.querySelector('[data-testid="rate-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne((r) => r.url.startsWith('/api/v1/accounting/exchange-rates/20'));
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ rate: '6.9700' });
    request.flush({ date: '2026-12-02', currency: 'USD', rate: '6.9700', createdByName: 'Ana Contadora' });
    httpOf().expectOne('/api/v1/accounting/exchange-rates').flush([]);
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/exchange-rates/effective').flush({ date: '2026-12-02', currency: 'USD', rate: '6.9700', rateDate: '2026-12-02', source: 'RATE' });
  });
});

describe('settings sections without permission', () => {
  afterEach(() => httpOf().verify());

  it.each([
    ['mappings', MappingsSection],
    ['cost centers', CostCentersSection],
    ['exchange rates', ExchangeRatesSection],
  ] as const)('%s: a 403 shows the no-access state instead of the error', (_name, section) => {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent<unknown>(section as Type<unknown>);
    fixture.detectChanges();
    const pending = httpOf().match(() => true);
    expect(pending.length).toBeGreaterThan(0);
    pending[0].flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    // a request that was already in flight alongside the first one is dropped by the failed load
    for (const request of pending.slice(1)) if (!request.cancelled) request.flush([], { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    const content = text(fixture.nativeElement);
    expect(content).toContain('No tienes permiso para ver');
    expect(content).not.toContain('Reintentar');
  });
});
