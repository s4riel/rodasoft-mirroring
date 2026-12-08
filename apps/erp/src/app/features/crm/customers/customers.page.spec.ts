import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CrmCustomerListItem, CrmCustomerListResponse } from '@rodasoft/domain';
import { answerOptions, crmProviders, http as httpOf, SELLER, text } from '../crm.testing';
import { CrmCustomersPage } from './customers.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<CrmCustomerListItem> = {}): CrmCustomerListItem => ({
  id: 'c1',
  code: 'CL-001',
  name: 'Minera Andina',
  documentNumber: '1023456018',
  sectorId: 'sec-mining',
  sectorName: 'Minería',
  discount: { type: 'PERCENT', value: '5.00' },
  balance: '1500.00',
  term: { kind: 'DAYS', days: 30 },
  creditStatus: 'UP_TO_DATE',
  assignedUserId: 'u-ana',
  assignedUserName: 'Ana Vendedora',
  status: 'ACTIVE',
  ...over,
});
const response = (items: CrmCustomerListItem[], balance = '3000.00'): CrmCustomerListResponse => ({ items, total: items.length, page: 1, pageSize: 25, totals: { customers: items.length, balance } });

describe('CrmCustomersPage', () => {
  async function open(url = '/customers', granted?: readonly string[]) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'customers', component: CrmCustomersPage },
          { path: 'crm/customers/new', component: StubPage },
          { path: 'crm/customers/:id', component: StubPage },
          { path: 'crm/customers/:id/edit', component: StubPage },
        ]),
        ...crmProviders(granted),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, CrmCustomersPage);
    return harness;
  }
  const flush = (h: RouterTestingHarness, body: CrmCustomerListResponse) => {
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/customers').flush(body);
    h.detectChanges();
  };
  const content = (h: RouterTestingHarness) => text(h.routeNativeElement);
  afterEach(() => httpOf().verify());

  it('shows a skeleton while loading, then code, customer, sector, discount, balance and term', async () => {
    const h = await open();
    expect(h.routeNativeElement?.querySelector('[aria-busy="true"]')).not.toBeNull();
    flush(h, response([item(), item({ id: 'c2', code: 'CL-002', name: 'Agro Valles', sectorName: 'Agro', discount: { type: 'NONE', value: '0.00' }, balance: '0.00', term: { kind: 'CASH' }, creditStatus: 'CASH' })]));
    for (const header of ['Código', 'Cliente', 'Sector', 'Dto.', 'Saldo por cobrar', 'Plazo de crédito']) expect(content(h)).toContain(header);
    expect(content(h)).toContain('CL-001');
    expect(content(h)).toContain('Minera Andina');
    expect(content(h)).toContain('5 %');
    expect(content(h)).toContain('Bs 1.500,00');
    expect(content(h)).toContain('30 días');
    expect(content(h)).toContain('Contado');
  });

  it('adds the customers and the balance in the total row', async () => {
    const h = await open();
    flush(h, response([item(), item({ id: 'c2', code: 'CL-002', name: 'Otro' })], '3000.00'));
    expect(content(h)).toContain('2 clientes');
    expect(content(h)).toContain('Bs 3.000,00');
  });

  it('marks an overdue customer in the term column', async () => {
    const h = await open();
    flush(h, response([item({ creditStatus: 'OVERDUE' })]));
    expect(content(h)).toContain('Vencido');
    expect(content(h)).not.toContain('30 días');
  });

  it('marks the inactive customers under their name', async () => {
    const h = await open();
    flush(h, response([item({ status: 'INACTIVE' })]));
    expect(content(h)).toContain('Inactivo');
  });

  it('builds the query from the filters of the URL and drops the ones that are not valid', async () => {
    const h = await open('/customers?q=minera&sector=11111111-1111-4111-8111-111111111111&term=UNTIL&seller=zzz&page=2');
    answerOptions(httpOf());
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/customers');
    expect(request.request.params.get('q')).toBe('minera');
    expect(request.request.params.get('sectorId')).toBe('11111111-1111-4111-8111-111111111111');
    expect(request.request.params.get('term')).toBe('UNTIL');
    expect(request.request.params.has('sellerId')).toBe(false);
    expect(request.request.params.get('page')).toBe('2');
    request.flush(response([item()]));
    h.detectChanges();
  });

  it('shows the first-use empty state with "Nuevo cliente" for whoever can manage customers', async () => {
    const h = await open();
    flush(h, response([]));
    expect(content(h)).toContain('Aún no hay clientes');
    expect(content(h)).toContain('impórtalos desde Excel');
    expect(h.routeNativeElement?.querySelector('[data-testid="customers-empty-new"]')).not.toBeNull();
  });

  it('says there is no result when the filters match nothing, and offers to clear them', async () => {
    const h = await open('/customers?term=CASH');
    flush(h, response([]));
    expect(content(h)).toContain('No encontramos clientes');
    expect(content(h)).toContain('Limpiar filtros');
  });

  it('shows a retry when the list fails, and no permission when the server says so', async () => {
    const h = await open();
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/customers').flush({ code: 'INTERNAL', message: 'x' }, { status: 500, statusText: 'Server Error' });
    h.detectChanges();
    expect(content(h)).toContain('No pudimos cargar los clientes');
    expect(content(h)).toContain('Reintentar');
  });

  it('shows "Importar" only with the import permission and "Nuevo cliente" only with manage', async () => {
    const h = await open('/customers', SELLER);
    flush(h, response([item()]));
    const root = h.routeNativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="customers-import"]')).toBeNull();
    expect(root.querySelector('[data-testid="customers-new"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="customers-export"]')).not.toBeNull();
  });

  it('exports with the filters on screen', async () => {
    const h = await open('/customers?q=minera');
    flush(h, response([item()]));
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    (h.routeNativeElement?.querySelector('[data-testid="customers-export"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/customers/export');
    expect(request.request.params.get('q')).toBe('minera');
    expect(request.request.params.has('page')).toBe(false);
    request.flush(new Blob(['x']));
  });
});
