import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CustomerContactItem, CustomerOverview } from '@rodasoft/domain';
import { RowActionComponent, TabsComponent } from '@rodasoft/ui';
import { CUSTOMER, crmProviders, http as httpOf, text } from '../crm.testing';
import { CrmCustomerDetailPage } from './customer-detail.page';

const OVERVIEW: CustomerOverview = {
  customer: CUSTOMER,
  purchasesYear: '12500.00',
  year: 2026,
  lastPurchaseDay: '2026-11-10',
  nextDueDay: '2026-12-01',
  balance: '1500.00',
  overdue: '0.00',
  openCreditSales: 2,
  creditStatus: 'UP_TO_DATE',
  term: { kind: 'DAYS', days: 30 },
  recentDocuments: [{ kind: 'SALE', id: 's1', number: 'V-000231', day: '2026-11-10', dueDay: '2026-12-10', total: '490.00', status: 'COMPLETED' }],
  files: [{ id: 'f1', name: 'RUT.pdf', sizeBytes: 20480, uploadedAt: '2026-11-01T15:00:00.000Z' }],
  openOpportunities: 1,
  nextActivity: { id: 'a1', type: 'CALL', scheduledAt: '2026-11-25T14:00:00.000Z' },
};
const contact = (over: Partial<CustomerContactItem> = {}): CustomerContactItem => ({
  id: 'ct1',
  customerId: 'c1',
  name: 'Ana Rojas',
  role: 'Jefa de compras',
  phone: '71234567',
  whatsapp: '71234567',
  email: 'ana@minera.test',
  note: null,
  isPrimary: true,
  ...over,
});

describe('CrmCustomerDetailPage', () => {
  async function open(overview: CustomerOverview = OVERVIEW, contacts: CustomerContactItem[] = [contact()], granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'crm/customers/:id', component: CrmCustomerDetailPage }]), ...crmProviders(granted)] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm/customers/c1', CrmCustomerDetailPage);
    httpOf().expectOne('/api/v1/crm/customers/c1/overview').flush(overview);
    httpOf().expectOne('/api/v1/crm/customers/c1/contacts').flush(contacts);
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/history').flush([]);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const tab = (h: RouterTestingHarness, value: string) => {
    h.fixture.debugElement.query(By.directive(TabsComponent)).componentInstance.selected.set(value);
    h.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('shows the header and the summary with the year, the balance and the commercial conditions', async () => {
    const h = await open();
    const content = text(root(h));
    expect(content).toContain('Minera Andina S.A.');
    expect(content).toContain('CL-001 · Minería · NIT 1023456018 · cliente desde 10/01/2026');
    expect(content).toContain('Compras de 2026');
    expect(content).toContain('Bs 12.500,00');
    expect(content).toContain('Bs 1.500,00');
    expect(content).toContain('Próximo vencimiento 01/12/2026');
    expect(content).toContain('Datos fiscales');
    expect(content).toContain('Condiciones comerciales');
    expect(content).toContain('30 días');
    expect(content).toContain('5 %');
    expect(content).toContain('Ana Vendedora');
    expect(content).toContain('V-000231');
    expect(content).toContain('RUT.pdf');
    expect(content).toContain('Creado');
  });

  it('starts a quote from the record and edits the customer', async () => {
    const h = await open();
    expect(root(h).querySelector('[data-testid="customer-new-quote"]')).not.toBeNull();
    expect(root(h).querySelector('[data-testid="customer-edit"]')).not.toBeNull();
    expect(root(h).querySelector('[data-testid="customer-new-activity"]')).not.toBeNull();
  });

  it('hides the actions the permissions do not allow', async () => {
    const h = await open(OVERVIEW, [contact()], ['crm.customers.view']);
    expect(root(h).querySelector('[data-testid="customer-new-quote"]')).toBeNull();
    expect(root(h).querySelector('[data-testid="customer-edit"]')).toBeNull();
    expect(root(h).querySelector('[data-testid="customer-status"]')).toBeNull();
  });

  it('loads the documents history when its tab opens', async () => {
    const h = await open();
    tab(h, 'documents');
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/customers/c1/documents-history');
    request.flush({
      items: [
        { kind: 'SALE', id: 's1', number: 'V-000231', day: '2026-11-10', dueDay: '2026-12-10', total: '490.00', status: 'COMPLETED' },
        { kind: 'QUOTE', id: 'q1', number: 'COT-000012', day: '2026-11-05', dueDay: '2026-11-12', total: '900.00', status: 'SENT' },
      ],
      total: 2,
      page: 1,
      pageSize: 10,
    });
    h.detectChanges();
    const content = text(root(h));
    for (const header of ['Documento', 'Tipo', 'Fecha', 'Venc.', 'Total', 'Estado']) expect(content).toContain(header);
    expect(content).toContain('Venta');
    expect(content).toContain('Cotización');
    expect(content).toContain('Bs 900,00');
  });

  it('warns of an overdue balance in "Saldo y crédito"', async () => {
    const h = await open({ ...OVERVIEW, overdue: '300.00', creditStatus: 'OVERDUE' });
    tab(h, 'credit');
    expect(text(root(h))).toContain('Saldo vencido');
    expect(text(root(h))).toContain('Vencido: Bs 300,00');
    expect(root(h).querySelector('[data-testid="customer-edit-credit"]')).not.toBeNull();
  });

  it('lists the contacts with the primary marked, and opens WhatsApp or the mail from its menu', async () => {
    const h = await open(OVERVIEW, [contact(), contact({ id: 'ct2', name: 'Beto Gómez', isPrimary: false, whatsapp: null })]);
    tab(h, 'contacts');
    const rows = Array.from(root(h).querySelectorAll('[data-testid="contact-row"]'));
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('Principal');
    expect(text(rows[1])).not.toContain('Principal');
    const windowOpen = jest.spyOn(window, 'open').mockReturnValue(null);
    h.fixture.debugElement.queryAll(By.directive(RowActionComponent))[0]?.componentInstance.selected.emit('whatsapp');
    expect(windowOpen).toHaveBeenCalledWith('https://wa.me/59171234567', '_blank', 'noopener');
    windowOpen.mockRestore();
  });

  it('shows a viewer only the contact actions that do not change anything', async () => {
    const h = await open(OVERVIEW, [contact()], ['crm.customers.view']);
    tab(h, 'contacts');
    const items = h.fixture.debugElement.queryAll(By.directive(RowActionComponent))[0]?.componentInstance.items() as { key: string }[];
    expect(items.map((item) => item.key)).toEqual(['whatsapp', 'mail']);
  });

  it('deactivates the customer after confirming it', async () => {
    const h = await open();
    (root(h).querySelector('[data-testid="customer-status"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(document.body)).toContain('ya no aparecerá en el punto de venta');
    (document.querySelector('[data-testid="customer-status-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/customers/c1/deactivate').flush({ ...CUSTOMER, status: 'INACTIVE' });
    httpOf().expectOne('/api/v1/crm/customers/c1/overview').flush({ ...OVERVIEW, customer: { ...CUSTOMER, status: 'INACTIVE' } });
    httpOf().expectOne('/api/v1/crm/customers/c1/contacts').flush([]);
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/history').flush([]);
  });

  it('shows no access, not a generic error, when the server answers 403', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'crm/customers/:id', component: CrmCustomerDetailPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm/customers/c1', CrmCustomerDetailPage);
    httpOf().expectOne('/api/v1/crm/customers/c1/overview').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    httpOf().expectOne('/api/v1/crm/customers/c1/contacts').flush([]);
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/history').flush([]);
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('No tienes permiso para ver este cliente');
  });

  it('shows a retry when the record fails to load', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'crm/customers/:id', component: CrmCustomerDetailPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm/customers/c1', CrmCustomerDetailPage);
    httpOf().expectOne('/api/v1/crm/customers/c1/overview').flush({ code: 'CUSTOMER_NOT_FOUND', message: 'x' }, { status: 404, statusText: 'Not Found' });
    httpOf().expectOne('/api/v1/crm/customers/c1/contacts').flush([]);
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/history').flush([]);
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('No pudimos cargar el cliente');
    expect(text(harness.routeNativeElement)).toContain('El cliente ya no existe o no tienes acceso a él.');
  });
});
