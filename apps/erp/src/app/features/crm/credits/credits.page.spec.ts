import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CrmCreditListItem, Page } from '@rodasoft/domain';
import { answerOptions, CUSTOMER, crmProviders, http as httpOf, text } from '../crm.testing';
import { CrmCreditFormPage } from './credit-form.page';
import { CrmCreditsPage } from './credits.page';

@Component({ template: '' })
class StubPage {}

const item = (over: Partial<CrmCreditListItem> = {}): CrmCreditListItem => ({
  id: 'c1',
  code: 'CL-001',
  name: 'Minera Andina',
  term: { kind: 'DAYS', days: 30 },
  discount: { type: 'PERCENT', value: '5.00' },
  balance: '1500.00',
  overdue: '0.00',
  creditStatus: 'UP_TO_DATE',
  assignedUserName: 'Ana Vendedora',
  ...over,
});
const page = (items: CrmCreditListItem[]): Page<CrmCreditListItem> => ({ items, total: items.length, page: 1, pageSize: 25 });

describe('CrmCreditsPage', () => {
  async function open(body: Page<CrmCreditListItem>) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'credits', component: CrmCreditsPage }, { path: 'crm/credits/:id', component: StubPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/credits', CrmCreditsPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/credits').flush(body);
    harness.detectChanges();
    return harness;
  }
  afterEach(() => httpOf().verify());

  it('lists code, customer, term, discount, balance and status', async () => {
    const h = await open(page([item(), item({ id: 'c2', code: 'CL-002', name: 'Agro Valles', term: { kind: 'CASH' }, discount: { type: 'NONE', value: '0.00' }, balance: '0.00', creditStatus: 'CASH' }), item({ id: 'c3', code: 'CL-003', name: 'Transporte', term: { kind: 'UNTIL', day: '2026-11-30' }, creditStatus: 'OVERDUE' })]));
    const content = text(h.routeNativeElement);
    for (const header of ['Código', 'Cliente', 'Plazo', 'Dto.', 'Saldo por cobrar', 'Estado']) expect(content).toContain(header);
    expect(content).toContain('30 días');
    expect(content).toContain('Contado');
    expect(content).toContain('Hasta 30/11/2026');
    expect(content).toContain('Al día');
    expect(content).toContain('Vencido');
  });

  it('filters by term, status and seller through the API', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'credits', component: CrmCreditsPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/credits?term=15&status=OVERDUE&seller=11111111-1111-4111-8111-111111111111', CrmCreditsPage);
    answerOptions(httpOf());
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/credits');
    expect(request.request.params.get('term')).toBe('15');
    expect(request.request.params.get('status')).toBe('OVERDUE');
    expect(request.request.params.get('sellerId')).toBe('11111111-1111-4111-8111-111111111111');
    request.flush(page([]));
  });
});

describe('CrmCreditFormPage', () => {
  async function open(granted?: readonly string[]) {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'crm/credits/:id', component: CrmCreditFormPage }, { path: 'crm/customers/:id', component: StubPage }]), ...crmProviders(granted)],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm/credits/c1', CrmCreditFormPage);
    answerOptions(httpOf());
    httpOf().expectOne('/api/v1/crm/customers/c1').flush(CUSTOMER);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const chip = (h: RouterTestingHarness, label: string) =>
    (Array.from(root(h).querySelectorAll('rs-filter-chip button')) as HTMLButtonElement[]).find((button) => text(button) === label) as HTMLButtonElement;
  const type = (h: RouterTestingHarness, selector: string, value: string) => {
    const input = root(h).querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    h.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('shows the current term and discount against the new ones', async () => {
    const h = await open();
    expect(text(root(h).querySelector('[data-testid="credit-current-term"]'))).toBe('30 días');
    expect(text(root(h).querySelector('[data-testid="credit-next-term"]'))).toBe('30 días');
    chip(h, '15 días').click();
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="credit-next-term"]'))).toBe('15 días');
    chip(h, 'Fecha personalizada').click();
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="credit-next-term"]'))).toBe('Fecha personalizada');
  });

  it('asks for the reason and sends the change to the credit endpoint', async () => {
    const h = await open();
    chip(h, 'Contado').click();
    h.detectChanges();
    (root(h).querySelector('[data-testid="credit-save"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(root(h))).toContain('Escribe el motivo del cambio.');
    httpOf().expectNone('/api/v1/crm/customers/c1/credit');
    type(h, '[data-testid="credit-reason"]', 'Pidió pagar al contado');
    (root(h).querySelector('[data-testid="credit-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/customers/c1/credit');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({ mode: 'CASH', termDays: null, until: null, discountType: 'PERCENT', discountValue: '5.00', reason: 'Pidió pagar al contado' });
    request.flush({ ...CUSTOMER, creditEnabled: false });
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/crm/customers/c1');
  });

  it('needs a future date for a custom term', async () => {
    const h = await open();
    chip(h, 'Fecha personalizada').click();
    h.detectChanges();
    type(h, '[data-testid="credit-reason"]', 'Proyecto de obra');
    (root(h).querySelector('[data-testid="credit-save"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(root(h))).toContain('Elige una fecha posterior a hoy.');
    httpOf().expectNone('/api/v1/crm/customers/c1/credit');
  });

  it('shows the server answer when Management is refused', async () => {
    const h = await open();
    chip(h, '5 días').click();
    h.detectChanges();
    type(h, '[data-testid="credit-reason"]', 'Cambio');
    (root(h).querySelector('[data-testid="credit-save"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/customers/c1/credit').flush({ code: 'CUSTOMER_CREDIT_FORBIDDEN', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="credit-error"]'))).toContain('Solo Gerencia puede cambiar el plazo de crédito y el descuento.');
  });
});
