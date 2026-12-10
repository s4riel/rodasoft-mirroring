import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseOrderDetail, PurchaseOrderEditorContext, SupplierListItem } from '@rodasoft/domain';
import { PurchaseOrderFormPage } from './order-form.page';
import { toastText } from '../../../core/toasts.testing';

@Component({ template: '' })
class StubPage {}

const CONTEXT: PurchaseOrderEditorContext = {
  usdExchangeRate: '6.9600',
  approvalThreshold: null,
  branches: [
    { id: 'b1', name: 'Huayna Kapac', warehouseId: 'w1', warehouseName: 'Principal' },
    { id: 'b2', name: 'Sacaba', warehouseId: 'w2', warehouseName: 'Principal Sacaba' },
  ],
};
const supplier = (over: Partial<SupplierListItem> = {}): SupplierListItem => ({
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'VERIFIED',
  status: 'ACTIVE',
  purchasesCount: 0,
  balance: '0.00',
  termLabel: '30 días',
  ...over,
});
const SUPPLIERS = [supplier(), supplier({ id: 's2', code: 'PR-004', name: 'SKF Sweden', origin: 'FOREIGN', currency: 'USD', nit: null, nitStatus: 'NOT_APPLICABLE', termLabel: '50 % anticipo' })];
const order = (over: Partial<PurchaseOrderDetail> = {}): PurchaseOrderDetail => ({
  id: 'o1',
  number: 'OC-0034',
  status: 'DRAFT',
  supplier: { id: 's1', code: 'PR-001', name: 'Distribuidora Andina', origin: 'DOMESTIC', nit: '1020304110' },
  branch: { id: 'b1', name: 'Huayna Kapac' },
  warehouse: { id: 'w1', name: 'Principal' },
  currency: 'BOB',
  exchangeRate: '1.0000',
  paymentTermDays: 30,
  advancePercent: null,
  termLabel: '30 días',
  expectedAt: '2030-01-10',
  notes: null,
  total: '125.00',
  totalInBob: '125.00',
  createdAt: '2026-11-14T15:00:00.000Z',
  createdBy: 'Ana',
  updatedAt: '2026-11-14T15:00:00.000Z',
  lines: [{ id: 'l1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', quantity: 10, unitCost: '12.5000', subtotal: '125.00', stock: 4, stockFlag: 'NORMAL' }],
  timeline: [],
  approval: null,
  autoApproved: false,
  canEdit: true,
  canSubmit: true,
  canCancel: true,
  sendVia: null,
  sentToEmail: null,
  supplierEmail: null,
  canDecide: false,
  canSend: false,
  ...over,
});

describe('PurchaseOrderFormPage', () => {
  let http: HttpTestingController;

  async function open(url = '/purchasing/orders/new', context: PurchaseOrderEditorContext = CONTEXT, existing?: PurchaseOrderDetail) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/orders/new', component: PurchaseOrderFormPage },
          { path: 'purchasing/orders/:id/edit', component: PurchaseOrderFormPage },
          { path: 'purchasing/orders/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, PurchaseOrderFormPage);
    http.expectOne('/api/v1/purchasing/orders/context').flush(context);
    http.expectOne((r) => r.url === '/api/v1/purchasing/suppliers').flush({ items: SUPPLIERS, total: 2, page: 1, pageSize: 100, totals: { BOB: '0.00', USD: '0.00' } });
    if (existing) http.expectOne(`/api/v1/purchasing/orders/${existing.id}`).flush(existing);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => root(h).textContent ?? '';
  const type = (h: RouterTestingHarness, selector: string, value: string) => {
    const input = root(h).querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    h.detectChanges();
  };
  const pick = (h: RouterTestingHarness, id: string, label: string) => {
    (root(h).querySelector(`#${id}`) as HTMLElement).click();
    h.detectChanges();
    (Array.from(root(h).querySelectorAll('[role="option"]')).find((o) => o.textContent?.includes(label)) as HTMLElement).click();
    h.detectChanges();
  };
  const click = (h: RouterTestingHarness, testId: string) => {
    (root(h).querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    h.detectChanges();
  };
  /** Types in the product box and lets the debounce pass, then answers the search. */
  const searchAndAdd = async (h: RouterTestingHarness, query: string, results: object[]) => {
    type(h, '#order-product', query);
    await new Promise((resolve) => setTimeout(resolve, 350));
    http.expectOne((r) => r.url === '/api/v1/purchasing/orders/product-search').flush({ items: results });
    h.detectChanges();
  };
  afterEach(() => http.verify());

  const PRODUCT = { id: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', brandName: 'SKF', stock: 4 };

  it('asks for the supplier, the delivery and the branch, and shows that the number comes when the draft is saved', async () => {
    const h = await open();
    expect(text(h)).toContain('Nueva orden de compra');
    expect(text(h)).toContain('El número OC se asigna al guardar el borrador.');
    for (const label of ['Proveedor', 'Entrega estimada', 'Sucursal que recibe', 'Moneda']) expect(text(h)).toContain(label);
    expect((root(h).querySelector('#order-term') as HTMLInputElement).value).toBe('Se toma del proveedor');
  });

  it('takes the term and the currency from the supplier, and shows the rate only in USD', async () => {
    const h = await open();
    pick(h, 'order-supplier', 'Distribuidora Andina');
    expect((root(h).querySelector('#order-term') as HTMLInputElement).value).toBe('30 días (del proveedor)');
    expect((root(h).querySelector('[data-testid="order-rate"]') as HTMLInputElement).value).toBe('No aplica en bolivianos');
    pick(h, 'order-supplier', 'SKF Sweden');
    expect((root(h).querySelector('#order-term') as HTMLInputElement).value).toBe('50 % anticipo (del proveedor)');
    expect((root(h).querySelector('[data-testid="order-rate"]') as HTMLInputElement).value).toBe('Bs 6,9600 por USD');
    expect(text(h)).toContain('Total en Bs');
  });

  it('preselects the supplier that the link brings', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s2');
    expect((root(h).querySelector('#order-term') as HTMLInputElement).value).toBe('50 % anticipo (del proveedor)');
    // and the first branch
    expect(text(h)).toContain('Huayna Kapac');
    expect(text(h)).toContain('Almacén: Principal');
  });

  it('searches products in the receiving warehouse and adds one with its stock, computing the total as it is typed', async () => {
    const h = await open();
    await searchAndAdd(h, '6205', [PRODUCT]);
    expect(text(h)).toContain('6205-2RS');
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(h)).toContain('Productos de la orden (1)');
    expect(root(h).querySelector('[data-testid="order-lines"] tbody td:nth-child(2)')?.textContent?.trim()).toBe('4');
    type(h, 'input[aria-label="Cantidad de 6205-2RS"]', '10');
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '12,5');
    expect(root(h).querySelector('[data-testid="order-total"]')?.textContent).toBe('Bs 125,00');
    expect(text(h)).toContain('Bs 125,00');
  });

  it('shows the total in USD with its equivalent in Bs', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s2');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Cantidad de 6205-2RS"]', '10');
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '100');
    expect(root(h).querySelector('[data-testid="order-total"]')?.textContent).toBe('USD 1.000,00');
    expect(text(h)).toContain('Bs 6.960,00');
  });

  it('says before sending that an order under the approval threshold approves itself', async () => {
    const h = await open('/purchasing/orders/new', { ...CONTEXT, approvalThreshold: '5000.00' });
    expect(text(h)).toContain('Gerencia la revisa');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Cantidad de 6205-2RS"]', '1');
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '100');
    expect(text(h)).toContain('se aprobará sola');
  });

  it('does not save without a supplier, a delivery day or a branch, and says what is missing', async () => {
    const h = await open();
    (root(h).querySelector('#order-branch') as HTMLElement).click();
    h.detectChanges();
    click(h, 'order-save-draft');
    expect(text(h)).toContain('Elige el proveedor.');
    expect(text(h)).toContain('Indica la entrega estimada.');
    http.expectNone('/api/v1/purchasing/orders');
  });

  it('does not send to approval an order without products, nor one with a wrong quantity or cost', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s1');
    type(h, '#order-expected', '2030-01-10');
    click(h, 'order-submit');
    expect(text(h)).toContain('Agrega al menos un producto');
    http.expectNone('/api/v1/purchasing/orders');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '0');
    click(h, 'order-submit');
    expect(text(h)).toContain('Revisa las cantidades');
    http.expectNone('/api/v1/purchasing/orders');
  });

  it('saves a draft and opens it', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s1');
    type(h, '#order-expected', '2030-01-10');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Cantidad de 6205-2RS"]', '10');
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '12,5');
    click(h, 'order-save-draft');
    const request = http.expectOne('/api/v1/purchasing/orders');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      supplierId: 's1',
      currency: 'BOB',
      branchId: 'b1',
      expectedAt: '2030-01-10',
      notes: null,
      lines: [{ productId: 'p1', quantity: 10, unitCost: '12.5000' }],
    });
    request.flush(order());
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/o1');
  });

  it('"Enviar a aprobación" saves and then sends the draft to approval', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s1');
    type(h, '#order-expected', '2030-01-10');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '12.5');
    click(h, 'order-submit');
    http.expectOne('/api/v1/purchasing/orders').flush(order());
    const submit = http.expectOne('/api/v1/purchasing/orders/o1/submit');
    expect(submit.request.body).toEqual({ expectedUpdatedAt: '2026-11-14T15:00:00.000Z' });
    submit.flush(order({ status: 'PENDING_APPROVAL' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/o1');
  });

  it('keeps the saved draft and says why when sending it fails', async () => {
    const h = await open('/purchasing/orders/new?supplierId=s1');
    type(h, '#order-expected', '2030-01-10');
    await searchAndAdd(h, '6205', [PRODUCT]);
    (root(h).querySelector('#order-product-results button') as HTMLButtonElement).click();
    h.detectChanges();
    type(h, 'input[aria-label="Costo unitario de 6205-2RS"]', '12.5');
    click(h, 'order-submit');
    http.expectOne('/api/v1/purchasing/orders').flush(order());
    http.expectOne('/api/v1/purchasing/orders/o1/submit').flush({ code: 'SUPPLIER_INACTIVE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/o1');
  });

  it('loads a draft to edit it and saves with PATCH and the `updatedAt` it read', async () => {
    const h = await open('/purchasing/orders/o1/edit', CONTEXT, order());
    expect(text(h)).toContain('Editar OC-0034');
    expect((root(h).querySelector('#order-expected') as HTMLInputElement).value).toBe('2030-01-10');
    expect((root(h).querySelector('input[aria-label="Cantidad de 6205-2RS"]') as HTMLInputElement).value).toBe('10');
    expect((root(h).querySelector('input[aria-label="Costo unitario de 6205-2RS"]') as HTMLInputElement).value).toBe('12.5000');
    type(h, 'input[aria-label="Cantidad de 6205-2RS"]', '20');
    click(h, 'order-save-draft');
    const request = http.expectOne('/api/v1/purchasing/orders/o1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({ lines: [{ productId: 'p1', quantity: 20, unitCost: '12.5000' }], expectedUpdatedAt: '2026-11-14T15:00:00.000Z' });
    request.flush(order());
    await h.fixture.whenStable();
  });

  it('shows the server error of a stale save', async () => {
    const h = await open('/purchasing/orders/o1/edit', CONTEXT, order());
    click(h, 'order-save-draft');
    http.expectOne('/api/v1/purchasing/orders/o1').flush({ code: 'PURCHASE_ORDER_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(toastText()).toContain('Otro usuario modificó esta orden');
  });

  it('shows the no-permission state when the context is refused', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'purchasing/orders/new', component: PurchaseOrderFormPage }]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/orders/new', PurchaseOrderFormPage);
    http.expectOne('/api/v1/purchasing/orders/context').flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    // the other request of the pair is cancelled by the first error
    http.match((r) => r.url === '/api/v1/purchasing/suppliers');
    harness.detectChanges();
    expect(text(harness)).toContain('No tienes permiso para crear órdenes de compra');
  });
});
