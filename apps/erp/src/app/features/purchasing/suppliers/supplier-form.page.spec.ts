import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SupplierDetail } from '@rodasoft/domain';
import { SupplierFormPage } from './supplier-form.page';

@Component({ template: '' })
class StubPage {}

const COUNTRIES = [
  { id: 'c-se', code: 'SE', name: 'Suecia' },
  { id: 'c-jp', code: 'JP', name: 'Japón' },
];

const detail = (over: Partial<SupplierDetail> = {}): SupplierDetail => ({
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'VERIFIED',
  nitVerifiedAt: null,
  nitVerifiedBy: null,
  country: null,
  paymentTermDays: 30,
  advancePercent: null,
  termLabel: '30 días',
  address: 'Av. Blanco Galindo',
  phone: null,
  email: null,
  contactName: null,
  categories: ['Rodamientos'],
  notes: null,
  status: 'ACTIVE',
  createdAt: '2026-11-01T12:00:00.000Z',
  createdBy: 'Ana',
  updatedAt: null,
  updatedBy: null,
  hasPurchases: false,
  kpis: { year: 2026, purchasesYear: { BOB: '0.00', USD: '0.00' }, balance: '0.00', nextDueDate: null, lastPurchase: null },
  balanceSplit: { invoices: '0.00', creditNotes: '0.00', advances: '0.00' },
  recentOrders: [],
  recentPayments: [],
  documents: [],
  ...over,
});

describe('SupplierFormPage', () => {
  let http: HttpTestingController;

  async function open(url = '/purchasing/suppliers/new') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/suppliers/new', component: SupplierFormPage },
          { path: 'purchasing/suppliers/:id/edit', component: SupplierFormPage },
          { path: 'purchasing/suppliers/:id', component: StubPage },
          { path: 'purchasing/suppliers', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, SupplierFormPage);
    http.expectOne('/api/v1/purchasing/suppliers/countries').flush(COUNTRIES);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => root(h).textContent ?? '';
  const type = (h: RouterTestingHarness, id: string, value: string) => {
    const input = root(h).querySelector(`#${id}`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    h.detectChanges();
  };
  const preview = (h: RouterTestingHarness, key: string) => root(h).querySelector(`[data-testid="preview-${key}"]`)?.textContent?.trim();
  const click = (h: RouterTestingHarness, testId: string) => {
    (root(h).querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('starts as a domestic supplier whose preview shows the placeholder name, a Bs balance of zero and the default term', async () => {
    const h = await open();
    expect(text(h)).toContain('Nuevo proveedor');
    expect(preview(h, 'name')).toBe('Nombre del proveedor');
    expect(preview(h, 'currency')).toBe('Bs');
    expect(preview(h, 'term')).toBe('30 días');
    expect(preview(h, 'balance')).toBe('Bs 0,00');
    expect(preview(h, 'identification')).toBe('Sin NIT (exterior)');
  });

  it('updates the preview as the form is filled: name, NIT, currency, term and balance', async () => {
    const h = await open();
    type(h, 'supplier-name', 'Rodamientos del Sur');
    type(h, 'supplier-nit', '1023456789');
    type(h, 'supplier-term', '15');
    expect(preview(h, 'name')).toBe('Rodamientos del Sur');
    expect(preview(h, 'identification')).toBe('1023456789');
    expect(preview(h, 'term')).toBe('15 días');
    type(h, 'supplier-term', '0');
    expect(preview(h, 'term')).toBe('Contado');
  });

  it('switches to a foreign supplier: no NIT, USD, a country and "50 % anticipo"', async () => {
    const h = await open();
    type(h, 'supplier-name', 'SKF Sweden AB');
    const exterior = Array.from(root(h).querySelectorAll('rs-radio-card')).find((card) => card.textContent?.includes('Exterior')) as HTMLElement;
    exterior.click();
    h.detectChanges();
    expect(root(h).querySelector('#supplier-nit')).toBeNull();
    expect(text(h)).toContain('Sin NIT (exterior)');
    expect(text(h)).toContain('País de origen');
    expect(preview(h, 'currency')).toBe('USD');
    expect(preview(h, 'identification')).toBe('Sin NIT (exterior)');
    expect(preview(h, 'term')).toBe('50 % anticipo');
    expect(preview(h, 'balance')).toBe('USD 0,00');
    // the name typed for the first origin is kept
    expect(preview(h, 'name')).toBe('SKF Sweden AB');
  });

  it('does not save without the required data and says what is missing', async () => {
    const h = await open();
    click(h, 'supplier-save');
    expect(text(h)).toContain('Escribe el nombre o la razón social.');
    expect(text(h)).toContain('Un proveedor nacional necesita su NIT.');
    http.expectNone('/api/v1/purchasing/suppliers');
  });

  it('checks the NIT with the SIAT before saving and shows what it answered', async () => {
    const h = await open();
    type(h, 'supplier-nit', '9991234567');
    click(h, 'supplier-check-nit');
    http.expectOne('/api/v1/purchasing/suppliers/verify-nit').flush({ nitStatus: 'OBSERVED', messages: ['NIT INACTIVO'] });
    h.detectChanges();
    expect(text(h)).toContain('NIT observado');
    expect(text(h)).toContain('NIT INACTIVO');
    // typing the NIT again discards the answer
    type(h, 'supplier-nit', '1020304110');
    expect(text(h)).not.toContain('NIT INACTIVO');
  });

  it('explains that the SIAT is down without blocking the save', async () => {
    const h = await open();
    type(h, 'supplier-nit', '1020304110');
    click(h, 'supplier-check-nit');
    http.expectOne('/api/v1/purchasing/suppliers/verify-nit').flush({ code: 'SIAT_UNAVAILABLE', message: 'x' }, { status: 503, statusText: 'Unavailable' });
    h.detectChanges();
    expect(text(h)).toContain('El SIAT no responde');
    expect(text(h)).toContain('quedará como NIT observado');
  });

  it('saves and opens the supplier', async () => {
    const h = await open();
    type(h, 'supplier-name', 'Rodamientos del Sur');
    type(h, 'supplier-nit', '1023456789');
    type(h, 'supplier-categories', 'Rodamientos, Retenes, ');
    click(h, 'supplier-save');
    const request = http.expectOne('/api/v1/purchasing/suppliers');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      name: 'Rodamientos del Sur',
      origin: 'DOMESTIC',
      nit: '1023456789',
      countryId: null,
      paymentTermDays: 30,
      advancePercent: null,
      categories: ['Rodamientos', 'Retenes'],
    });
    request.flush(detail({ id: 'new-id', code: 'PR-006' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/suppliers/new-id');
  });

  it('"Guardar y crear otro" saves and leaves the form empty for the next one, keeping the origin', async () => {
    const h = await open();
    const exterior = Array.from(root(h).querySelectorAll('rs-radio-card')).find((card) => card.textContent?.includes('Exterior')) as HTMLElement;
    exterior.click();
    h.detectChanges();
    type(h, 'supplier-name', 'SKF Sweden AB');
    // the country is chosen in the select
    const select = root(h).querySelector('#supplier-country') as HTMLElement;
    select.click();
    h.detectChanges();
    const option = Array.from(root(h).querySelectorAll('[role="option"]')).find((o) => o.textContent?.includes('Suecia')) as HTMLElement;
    option.click();
    h.detectChanges();
    click(h, 'supplier-save-another');
    const request = http.expectOne('/api/v1/purchasing/suppliers');
    expect(request.request.body).toMatchObject({ origin: 'FOREIGN', countryId: 'c-se', nit: null, advancePercent: '50' });
    request.flush(detail({ id: 'n1', code: 'PR-007', origin: 'FOREIGN', currency: 'USD', nit: null }));
    h.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/purchasing/suppliers/new');
    expect((root(h).querySelector('#supplier-name') as HTMLInputElement).value).toBe('');
    expect(preview(h, 'name')).toBe('Nombre del proveedor');
    expect(preview(h, 'currency')).toBe('USD');
    expect(root(h).querySelector('#supplier-nit')).toBeNull();
  });

  it('shows a duplicate NIT under the NIT field and keeps what was typed', async () => {
    const h = await open();
    type(h, 'supplier-name', 'Otro');
    type(h, 'supplier-nit', '1020304110');
    click(h, 'supplier-save');
    http.expectOne('/api/v1/purchasing/suppliers').flush({ code: 'SUPPLIER_NIT_DUPLICATE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(text(h)).toContain('Ya existe otro proveedor con este NIT.');
    expect((root(h).querySelector('#supplier-name') as HTMLInputElement).value).toBe('Otro');
  });

  it('loads a supplier to edit it, with the origin locked, and saves with PATCH', async () => {
    const h = await openEdit();
    expect(text(h)).toContain('Editar proveedor');
    expect((root(h).querySelector('#supplier-name') as HTMLInputElement).value).toBe('Distribuidora Andina');
    expect((root(h).querySelector('#supplier-nit') as HTMLInputElement).value).toBe('1020304110');
    expect(preview(h, 'name')).toBe('Distribuidora Andina');
    expect(root(h).querySelector('[data-testid="supplier-save-another"]')).toBeNull();
    type(h, 'supplier-name', 'Andina S.R.L.');
    click(h, 'supplier-save');
    const request = http.expectOne('/api/v1/purchasing/suppliers/s1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({ name: 'Andina S.R.L.', origin: 'DOMESTIC', nit: '1020304110' });
    request.flush(detail({ name: 'Andina S.R.L.' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/suppliers/s1');
  });

  async function openEdit() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/suppliers/:id/edit', component: SupplierFormPage },
          { path: 'purchasing/suppliers/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/suppliers/s1/edit', SupplierFormPage);
    http.expectOne('/api/v1/purchasing/suppliers/countries').flush(COUNTRIES);
    http.expectOne('/api/v1/purchasing/suppliers/s1').flush(detail());
    harness.detectChanges();
    return harness;
  }
});
