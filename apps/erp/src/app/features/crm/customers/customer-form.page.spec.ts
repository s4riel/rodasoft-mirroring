import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { answerOptions, CUSTOMER, crmProviders, http as httpOf, MANAGER, SELLER, text } from '../crm.testing';
import { CrmCustomerFormPage } from './customer-form.page';

@Component({ template: '' })
class StubPage {}

describe('CrmCustomerFormPage', () => {
  async function open(url: string, granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'crm/customers/new', component: CrmCustomerFormPage },
          { path: 'crm/customers/:id/edit', component: CrmCustomerFormPage },
          { path: 'crm/customers/:id', component: StubPage },
          { path: 'crm/customers', component: StubPage },
        ]),
        ...crmProviders(granted),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, CrmCustomerFormPage);
    answerOptions(httpOf());
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const type = (h: RouterTestingHarness, selector: string, value: string) => {
    const input = root(h).querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    h.detectChanges();
  };
  const click = (h: RouterTestingHarness, selector: string) => {
    (root(h).querySelector(selector) as HTMLElement).click();
    h.detectChanges();
  };
  /** The button inside the chip with this label (the chip host does not react to clicks). */
  const chip = (h: RouterTestingHarness, label: string) =>
    (Array.from(root(h).querySelectorAll('rs-filter-chip button')) as HTMLButtonElement[]).find((button) => text(button) === label) as HTMLButtonElement;
  afterEach(() => httpOf().verify());

  it('shows the preview card with the code of the next customer while it is new', async () => {
    const h = await open('/crm/customers/new');
    expect(text(root(h).querySelector('[data-testid="preview-code"]'))).toBe('CL-xxx (nuevo)');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    expect(text(root(h).querySelector('[data-testid="preview-name"]'))).toBe('Minera Sur');
  });

  it('refuses a name or a NIT that is missing or not valid, without calling the API', async () => {
    const h = await open('/crm/customers/new');
    click(h, '[data-testid="customer-save"]');
    expect(text(root(h))).toContain('Escribe la razón social.');
    expect(text(root(h))).toContain('Escribe el número de documento.');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    type(h, '[data-testid="customer-nit"]', '12');
    click(h, '[data-testid="customer-save"]');
    expect(text(root(h))).toContain('El documento no tiene un formato válido.');
    httpOf().expectNone('/api/v1/crm/customers');
  });

  it('creates the customer and opens its record', async () => {
    const h = await open('/crm/customers/new');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    type(h, '[data-testid="customer-nit"]', '1.023.456-018');
    click(h, '[data-testid="customer-save"]');
    const request = httpOf().expectOne('/api/v1/crm/customers');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({ name: 'Minera Sur', documentType: 5, documentNumber: '1.023.456-018', status: 'ACTIVE' });
    request.flush({ ...CUSTOMER, id: 'c9', code: 'CL-009' });
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/crm/customers/c9');
  });

  it('with credit chosen by Management, creates the customer and then sets the term through the credit endpoint', async () => {
    const h = await open('/crm/customers/new');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    type(h, '[data-testid="customer-nit"]', '1023456018');
    chip(h, '15 días').click();
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="preview-term"]'))).toBe('15 días');
    click(h, '[data-testid="customer-save"]');
    httpOf().expectOne('/api/v1/crm/customers').flush({ ...CUSTOMER, id: 'c9', creditEnabled: false, creditTermDays: null });
    const credit = httpOf().expectOne('/api/v1/crm/customers/c9/credit');
    expect(credit.request.method).toBe('PATCH');
    expect(credit.request.body).toMatchObject({ mode: 'DAYS', termDays: 15, reason: 'Alta del cliente' });
    credit.flush(CUSTOMER);
  });

  it('shows the term and the discount read-only to a seller, and never sends them', async () => {
    const h = await open('/crm/customers/new', SELLER);
    expect(text(root(h))).toContain('Solo Gerencia define el plazo de crédito y el descuento');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    type(h, '[data-testid="customer-nit"]', '1023456018');
    click(h, '[data-testid="customer-save"]');
    const request = httpOf().expectOne('/api/v1/crm/customers');
    expect(request.request.body).not.toHaveProperty('discountType');
    request.flush({ ...CUSTOMER, id: 'c9' });
    httpOf().expectNone('/api/v1/crm/customers/c9/credit');
  });

  it('answers a repeated document with the error and a link to the customer that has it', async () => {
    const h = await open('/crm/customers/new');
    type(h, '[data-testid="customer-name"]', 'Minera Sur');
    type(h, '[data-testid="customer-nit"]', '1023456018');
    click(h, '[data-testid="customer-save"]');
    httpOf().expectOne('/api/v1/crm/customers').flush(
      { code: 'CUSTOMER_DOCUMENT_DUPLICATED', message: 'dup', details: { customer: { id: 'c1' } } },
      { status: 409, statusText: 'Conflict' },
    );
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="customer-error"]'))).toContain('Ya existe un cliente con este documento.');
    expect(root(h).querySelector('[data-testid="customer-error"] a')?.getAttribute('href')).toBe('/crm/customers/c1');
  });

  it('loads a customer to edit, sends the version it read, and asks for a reason when the term changes', async () => {
    const h = await open('/crm/customers/c1/edit');
    httpOf().expectOne('/api/v1/crm/customers/c1').flush(CUSTOMER);
    h.detectChanges();
    expect((root(h).querySelector('[data-testid="customer-name"]') as HTMLInputElement).value).toBe('Minera Andina S.A.');
    expect(root(h).querySelector('[data-testid="customer-reason"]')).toBeNull();
    chip(h, 'Contado').click();
    h.detectChanges();
    click(h, '[data-testid="customer-save"]');
    expect(text(root(h))).toContain('Escribe el motivo del cambio.');
    httpOf().expectNone('/api/v1/crm/customers/c1');
    type(h, '[data-testid="customer-reason"]', 'Pidió pagar al contado');
    click(h, '[data-testid="customer-save"]');
    const update = httpOf().expectOne('/api/v1/crm/customers/c1');
    expect(update.request.method).toBe('PATCH');
    expect(update.request.body.expectedUpdatedAt).toBe(CUSTOMER.updatedAt);
    update.flush(CUSTOMER);
    const credit = httpOf().expectOne('/api/v1/crm/customers/c1/credit');
    expect(credit.request.body).toMatchObject({ mode: 'CASH', reason: 'Pidió pagar al contado' });
    credit.flush({ ...CUSTOMER, creditEnabled: false });
  });
});
