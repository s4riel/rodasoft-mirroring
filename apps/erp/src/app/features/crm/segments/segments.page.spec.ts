import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { CrmSegmentItem, CrmSegmentListResponse, SegmentMember, SegmentPreview } from '@rodasoft/domain';
import { RowActionComponent } from '@rodasoft/ui';
import { answerOptions, crmProviders, http as httpOf, text } from '../crm.testing';
import { SegmentFormPage } from './segment-form.page';
import { SegmentsPage } from './segments.page';

@Component({ template: '' })
class StubPage {}

const segment = (over: Partial<CrmSegmentItem> = {}): CrmSegmentItem => ({
  id: 'sg1',
  code: 'SG-01',
  name: 'Minería con descuento',
  rules: { sectorId: 'sec-mining', minDiscountPercent: '5' },
  status: 'ACTIVE',
  ownerId: 'u-ana',
  ownerName: 'Ana Vendedora',
  customers: 4,
  purchasesYear: '12000.00',
  ...over,
});
const list = (items: CrmSegmentItem[]): CrmSegmentListResponse => ({ items, total: items.length, page: 1, pageSize: 25, totals: { customers: items.reduce((sum, item) => sum + item.customers, 0), purchasesYear: '12000.00' } });
const member = (over: Partial<SegmentMember> = {}): SegmentMember => ({
  id: 'c1',
  code: 'CL-001',
  name: 'Minera Andina',
  contactName: 'Ana Rojas',
  phone: '2222222',
  whatsapp: '71234567',
  email: 'ana@minera.test',
  term: { kind: 'DAYS', days: 30 },
  discount: { type: 'PERCENT', value: '5.00' },
  ...over,
});

describe('SegmentsPage', () => {
  async function open(body: CrmSegmentListResponse) {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'segments', component: SegmentsPage }, { path: 'crm/segments/new', component: StubPage }, { path: 'crm/segments/:id/edit', component: StubPage }]), ...crmProviders()],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/segments', SegmentsPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/segments').flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the code, name, rule in words, customers, purchases of the year and status, with a total row', async () => {
    const h = await open(list([segment(), segment({ id: 'sg2', code: 'SG-02', name: 'Borrador', rules: { lastPurchaseOverDays: 60 }, status: 'DRAFT', customers: 2 })]));
    const content = text(root(h));
    for (const header of ['Código', 'Segmento', 'Regla', 'Clientes', 'Compras del año', 'Estado']) expect(content).toContain(header);
    expect(content).toContain('SG-01');
    expect(content).toContain('Sector Minería · Descuento desde 5 %');
    expect(content).toContain('Sin compra hace más de 60 días');
    expect(content).toContain('Bs 12.000,00');
    expect(content).toContain('Activo');
    expect(content).toContain('Borrador');
    expect(content).toContain('2 segmentos');
  });

  it('shows the first-use empty state', async () => {
    const h = await open(list([]));
    expect(text(root(h))).toContain('Aún no hay segmentos');
  });

  it('exports a segment: Excel downloads the file, WhatsApp lists the chats one by one, mail opens the client', async () => {
    const h = await open(list([segment()]));
    h.fixture.debugElement.query(By.directive(RowActionComponent)).componentInstance.selected.emit('export');
    h.detectChanges();
    expect(text(document.querySelector('[data-testid="export-summary"]'))).toBe('SG-01 · Minería con descuento');

    // WhatsApp, one by one
    const options = Array.from(document.querySelectorAll('rs-segment-export-dialog rs-radio-card')) as HTMLElement[];
    (options.find((option) => text(option).includes('WhatsApp')) as HTMLElement).click();
    h.detectChanges();
    (document.querySelector('[data-testid="export-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/segments/sg1/members').flush([member(), member({ id: 'c2', name: 'Sin chat', whatsapp: null })]);
    h.detectChanges();
    const rows = document.querySelectorAll('[data-testid="whatsapp-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector('a')?.getAttribute('href')).toBe('https://wa.me/59171234567');
    expect(text(document.body)).toContain('1 cliente no tiene número de WhatsApp.');
    expect(text(document.body)).toContain('El sistema no envía mensajes');
  });
});

describe('SegmentFormPage', () => {
  const preview = (matching: number): SegmentPreview => ({ matching, total: 10, sample: [member()] });
  async function open(url = '/crm/segments/new') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'crm/segments/new', component: SegmentFormPage },
          { path: 'crm/segments/:id/edit', component: SegmentFormPage },
          { path: 'crm/segments', component: StubPage },
        ]),
        ...crmProviders(),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, SegmentFormPage);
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
  afterEach(() => httpOf().verify());

  it('counts "Clientes X de Y" as the rules change and says the rules in words', async () => {
    jest.useFakeTimers();
    try {
      const h = await open();
      type(h, '[data-testid="segment-last-purchase"]', '60');
      jest.advanceTimersByTime(400);
      const request = httpOf().expectOne('/api/v1/crm/segments/preview');
      expect(request.request.body.rules).toMatchObject({ lastPurchaseOverDays: 60 });
      request.flush(preview(3));
      h.detectChanges();
      expect(text(root(h).querySelector('[data-testid="segment-count"]'))).toBe('Clientes 3 de 10');
      expect(text(root(h))).toContain('Sin compra hace más de 60 días');
      expect(text(root(h))).toContain('CL-001 · Minera Andina');
    } finally {
      jest.useRealTimers();
    }
  });

  it('refuses a rule that is not valid before asking the server', async () => {
    jest.useFakeTimers();
    try {
      const h = await open();
      type(h, '[data-testid="segment-discount"]', '500');
      jest.advanceTimersByTime(400);
      httpOf().expectNone('/api/v1/crm/segments/preview');
      expect(text(root(h))).toContain('El descuento mínimo debe ser mayor que 0 y hasta 100.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('saves a draft without rules, but an active segment needs one', async () => {
    const h = await open();
    // the preview of the empty rules was asked for a moment after the form opened
    await new Promise((resolve) => setTimeout(resolve, 400));
    httpOf().match('/api/v1/crm/segments/preview').forEach((request) => request.flush(preview(10)));
    type(h, '[data-testid="segment-name"]', 'Todos');
    (root(h).querySelector('[data-testid="segment-save"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(root(h).querySelector('[data-testid="segment-error"]'))).toContain('necesita al menos una regla');
    httpOf().expectNone('/api/v1/crm/segments');
    (root(h).querySelector('[data-testid="segment-save-draft"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/segments');
    expect(request.request.body).toMatchObject({ name: 'Todos', status: 'DRAFT', rules: {} });
    request.flush(segment({ status: 'DRAFT' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/crm/segments');
  });
});
