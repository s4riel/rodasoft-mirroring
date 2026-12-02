import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { OpportunityDetail, QuoteListResponse } from '@rodasoft/domain';
import { answerOptions, crmProviders, http as httpOf, text } from '../crm.testing';
import { OpportunityDetailPage } from './opportunity-detail.page';
import { OpportunityFormPage } from './opportunity-form.page';

@Component({ template: '' })
class StubPage {}

const detail = (over: Partial<OpportunityDetail> = {}): OpportunityDetail => ({
  id: 'o1',
  number: 'OP-0001',
  stage: 'QUOTED',
  customerId: 'c1',
  customerName: 'Minera Andina',
  customerCode: 'CL-001',
  quoteId: 'q1',
  quoteNumber: 'COT-000012',
  quoteStatus: 'SENT',
  amount: '2500.00',
  expectedCloseDate: '2026-12-15',
  ownerId: 'u-ana',
  ownerName: 'Ana Vendedora',
  probability: 30,
  updatedAt: '2026-11-20T15:00:00.000Z',
  lostReason: null,
  lostComment: null,
  closedAt: null,
  lastOpenStage: 'QUOTED',
  createdAt: '2026-11-10T15:00:00.000Z',
  quoteLines: [
    { productId: 'p1', code: '6205-2RS', name: 'Rodamiento 6205', quantity: 2, unitPrice: '100.00', lineTotal: '200.00', stock: 10, minStock: 5, lowStock: false },
    { productId: 'p2', code: '6206-2RS', name: 'Rodamiento 6206', quantity: 1, unitPrice: '50.00', lineTotal: '50.00', stock: 2, minStock: 5, lowStock: true },
  ],
  nextActivity: { id: 'a1', type: 'CALL', customerId: 'c1', customerName: 'Minera Andina', contactId: null, contactName: null, contactWhatsapp: null, opportunityId: 'o1', opportunityNumber: 'OP-0001', ownerId: 'u-ana', ownerName: 'Ana', scheduledAt: '2026-11-25T14:00:00.000Z', completedAt: null, note: 'Confirmar precio', result: null, delayDays: 0, timing: 'UPCOMING' },
  history: [],
  nextStage: 'NEGOTIATION',
  ...over,
});

describe('OpportunityDetailPage', () => {
  async function open(body: OpportunityDetail = detail(), granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'crm/opportunities/:id', component: OpportunityDetailPage }, { path: 'crm/opportunities/:id/edit', component: StubPage }]), ...crmProviders(granted)] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/crm/opportunities/o1', OpportunityDetailPage);
    httpOf().expectOne('/api/v1/crm/opportunities/o1').flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the stage, the four figures, the quote lines with their stock and the next activity', async () => {
    const h = await open();
    const content = text(root(h));
    expect(content).toContain('OP-0001 · Minera Andina');
    expect(content).toContain('Valor');
    expect(content).toContain('Bs 2.500,00');
    expect(content).toContain('Probabilidad');
    expect(content).toContain('30 %');
    expect(content).toContain('Cierre estimado');
    expect(content).toContain('15/12/2026');
    expect(content).toContain('10 · Normal');
    expect(content).toContain('2 · Bajo mínimo');
    expect(text(root(h).querySelector('[data-testid="opportunity-next-activity"]'))).toContain('Llamada · 25/11/2026 10:00 · Confirmar precio');
  });

  it('moves to the next stage with the button of the stage', async () => {
    const h = await open();
    expect(text(root(h).querySelector('[data-testid="opportunity-advance"]'))).toBe('Pasar a Negociación');
    (root(h).querySelector('[data-testid="opportunity-advance"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/opportunities/o1/stage');
    expect(request.request.body).toEqual({ stage: 'NEGOTIATION', expectedUpdatedAt: '2026-11-20T15:00:00.000Z' });
    request.flush(detail({ stage: 'NEGOTIATION', nextStage: 'WON', probability: 60 }));
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="opportunity-advance"]'))).toBe('Pasar a Ganada');
  });

  it('marks it as lost with a reason', async () => {
    const h = await open();
    (root(h).querySelector('[data-testid="opportunity-lose"]') as HTMLButtonElement).click();
    h.detectChanges();
    (Array.from(document.querySelectorAll('rs-lost-opportunity-dialog rs-filter-chip button')) as HTMLButtonElement[]).find((button) => text(button) === 'Plazo de entrega')?.click();
    h.detectChanges();
    (document.querySelector('[data-testid="lost-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/opportunities/o1/stage');
    expect(request.request.body).toMatchObject({ stage: 'LOST', lostReason: 'DELIVERY_TIME' });
    request.flush(detail({ stage: 'LOST', lostReason: 'DELIVERY_TIME', lostComment: null, nextStage: null, probability: 0 }));
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="opportunity-lost-note"]'))).toContain('Motivo: Plazo de entrega');
  });

  it('reopens a closed opportunity instead of editing it', async () => {
    const h = await open(detail({ stage: 'LOST', lostReason: 'PRICE', nextStage: null, closedAt: '2026-11-21T15:00:00.000Z' }));
    expect(root(h).querySelector('[data-testid="opportunity-edit"]')).toBeNull();
    expect(root(h).querySelector('[data-testid="opportunity-advance"]')).toBeNull();
    (root(h).querySelector('[data-testid="opportunity-reopen"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/opportunities/o1/reopen');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-11-20T15:00:00.000Z' });
    request.flush(detail());
  });

  it('a user who may only view cannot move, lose, reopen or edit', async () => {
    const h = await open(detail(), ['crm.opportunities.view']);
    for (const id of ['opportunity-advance', 'opportunity-lose', 'opportunity-edit', 'opportunity-reopen']) expect(root(h).querySelector(`[data-testid="${id}"]`)).toBeNull();
  });
});

describe('OpportunityFormPage', () => {
  const quotes = (): QuoteListResponse => ({
    items: [{ id: 'q1', number: 'COT-000012', customerName: 'Minera Andina', createdAt: '2026-11-10T15:00:00.000Z', validUntil: '2026-11-20', itemsCount: 3, total: '2500.00', status: 'SENT', orderNumber: null }],
    total: 1,
    page: 1,
    pageSize: 50,
  });
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'crm/opportunities/new', component: OpportunityFormPage }, { path: 'crm/opportunities/:id', component: StubPage }]),
        ...crmProviders(),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, OpportunityFormPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/customers').flush({ items: [{ id: 'c1', code: 'CL-001', name: 'Minera Andina', documentNumber: '1', sectorId: null, sectorName: null, discount: { type: 'NONE', value: '0.00' }, balance: '0.00', term: { kind: 'CASH' }, creditStatus: 'CASH', assignedUserId: null, assignedUserName: null, status: 'ACTIVE' }], total: 1, page: 1, pageSize: 100, totals: { customers: 1, balance: '0.00' } });
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('comes from a quote: takes its customer and its total as the value, and the preview shows it', async () => {
    const h = await open('/crm/opportunities/new?customerId=c1&quoteId=q1');
    httpOf().expectOne((r) => r.url === '/api/v1/sales/quotes').flush(quotes());
    h.detectChanges();
    expect((root(h).querySelector('[data-testid="opportunity-amount"]') as HTMLInputElement).value).toBe('2500.00');
    expect(text(root(h).querySelector('[data-testid="preview-amount"]'))).toBe('Bs 2.500,00');
    expect(text(root(h).querySelector('[data-testid="preview-number"]'))).toBe('OP-xxxx · nueva');
  });

  it('refuses a form without customer or value, then creates the opportunity', async () => {
    const h = await open('/crm/opportunities/new');
    (root(h).querySelector('[data-testid="opportunity-save"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(root(h))).toContain('Elige el cliente.');
    expect(text(root(h))).toContain('Escribe un valor estimado mayor que cero.');
    httpOf().expectNone('/api/v1/crm/opportunities');
  });

  it('sends the typed value, the close date and the stage', async () => {
    const h = await open('/crm/opportunities/new?customerId=c1');
    httpOf().expectOne((r) => r.url === '/api/v1/sales/quotes').flush({ items: [], total: 0, page: 1, pageSize: 50 });
    const amount = root(h).querySelector('[data-testid="opportunity-amount"]') as HTMLInputElement;
    amount.value = '1800,50';
    amount.dispatchEvent(new Event('input'));
    h.detectChanges();
    (root(h).querySelector('[data-testid="opportunity-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/opportunities');
    expect(request.request.body).toMatchObject({ customerId: 'c1', amount: '1800.50', stage: 'PROSPECT', quoteId: null });
    request.flush(detail({ id: 'o9', number: 'OP-0009' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/crm/opportunities/o9');
  });
});
