import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { PurchaseOrderDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { PurchaseOrderDetailPage } from './order-detail.page';

@Component({ template: '' })
class StubPage {}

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
  expectedAt: '2026-12-10',
  notes: 'Entrega en puerta 2',
  total: '3500.00',
  totalInBob: '3500.00',
  createdAt: '2026-11-14T15:00:00.000Z',
  createdBy: 'Ana Rojas',
  updatedAt: '2026-11-14T15:00:00.000Z',
  lines: [
    { id: 'l1', productId: 'p1', sku: 'RL-1', code: '6205-2RS', name: 'Rodamiento 6205', quantity: 10, unitCost: '250.0000', subtotal: '2500.00', stock: 4, stockFlag: 'BELOW_MINIMUM' },
    { id: 'l2', productId: 'p2', sku: 'RL-2', code: '6204-2RS', name: 'Rodamiento 6204', quantity: 5, unitCost: '200.0000', subtotal: '1000.00', stock: 40, stockFlag: 'NORMAL' },
  ],
  timeline: [
    { key: 'DRAFT', state: 'current', date: '2026-11-14' },
    { key: 'PENDING_APPROVAL', state: 'pending', date: null },
    { key: 'APPROVED', state: 'pending', date: null },
    { key: 'SENT', state: 'pending', date: null },
    { key: 'RECEIVED', state: 'pending', date: null },
  ],
  approval: null,
  autoApproved: false,
  canEdit: true,
  canSubmit: true,
  canCancel: true,
  sendVia: null,
  sentToEmail: null,
  supplierEmail: 'ventas@andina.test',
  canDecide: false,
  canSend: false,
  ...over,
});

describe('PurchaseOrderDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: PurchaseOrderDetail | { failure: { status: number; code: string } }, granted = ['purchasing.orders.view', 'purchasing.orders.create']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/orders/:id', component: PurchaseOrderDetailPage },
          { path: 'purchasing/orders/:id/edit', component: StubPage },
          { path: 'purchasing/suppliers/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/orders/o1', PurchaseOrderDetailPage);
    const request = http.expectOne('/api/v1/purchasing/orders/o1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => root(h).textContent ?? '';
  const has = (h: RouterTestingHarness, testId: string) => root(h).querySelector(`[data-testid="${testId}"]`) !== null;
  const click = (h: RouterTestingHarness, testId: string) => {
    (root(h).querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('shows the timeline from the draft to the reception, with the date of each step', async () => {
    const h = await open(order());
    const timeline = root(h).querySelector('rs-status-timeline')?.textContent ?? '';
    const positions = ['Borrador', 'Por aprobar', 'Aprobada', 'Enviada al proveedor', 'Recibida'].map((step) => timeline.indexOf(step));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(timeline).toContain('14/11/2026');
  });

  it('shows the indicators: total, supplier and currency, term and approval', async () => {
    const h = await open(order());
    expect(root(h).querySelector('[data-testid="order-kpi-total"]')?.textContent).toContain('Bs 3.500,00');
    expect(text(h)).toContain('Distribuidora Andina');
    expect(text(h)).toContain('PR-001 · Bs');
    expect(text(h)).toContain('30 días');
    expect(text(h)).toContain('Sin enviar a aprobación');
  });

  it('shows each line with quantity, cost, subtotal, stock and "Normal" or "Bajo mínimo"', async () => {
    const h = await open(order());
    const rows = Array.from(root(h).querySelectorAll('rs-doc-table tbody tr')) as HTMLElement[];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('6205-2RS');
    expect(rows[0].textContent).toContain('Bs 250,00');
    expect(rows[0].textContent).toContain('Bs 2.500,00');
    expect(rows[0].textContent).toContain('Bajo mínimo');
    expect(rows[1].textContent).toContain('Normal');
  });

  it('shows the USD order with its rate and its equivalent in Bs', async () => {
    const h = await open(order({ currency: 'USD', exchangeRate: '6.9600', total: '100.00', totalInBob: '696.00' }));
    expect(root(h).querySelector('[data-testid="order-kpi-total"]')?.textContent).toContain('USD 100,00');
    expect(text(h)).toContain('≈ Bs 696,00');
    expect(text(h)).toContain('Bs 6,9600 por USD');
  });

  it('offers edit, send to approval and cancel on a draft to who creates orders', async () => {
    const h = await open(order());
    expect(has(h, 'order-edit')).toBe(true);
    expect(has(h, 'order-send-approval')).toBe(true);
    expect(has(h, 'order-cancel')).toBe(true);
    expect(has(h, 'order-print')).toBe(true);
  });

  it('offers none of those to who may only read orders, but still printing', async () => {
    const h = await open(order(), ['purchasing.orders.view']);
    expect(has(h, 'order-edit')).toBe(false);
    expect(has(h, 'order-send-approval')).toBe(false);
    expect(has(h, 'order-cancel')).toBe(false);
    expect(has(h, 'order-print')).toBe(true);
  });

  it('offers only "Anular" on an approved order and nothing once it was sent', async () => {
    const approved = await open(order({ status: 'APPROVED', canEdit: false, canSubmit: false, canCancel: true }));
    expect(has(approved, 'order-cancel')).toBe(true);
    expect(has(approved, 'order-edit')).toBe(false);
    expect(has(approved, 'order-send-approval')).toBe(false);
    TestBed.resetTestingModule();
    const sent = await open(order({ status: 'SENT', canEdit: false, canSubmit: false, canCancel: false }));
    expect(has(sent, 'order-cancel')).toBe(false);
    expect(text(sent)).toContain('Enviada al proveedor');
  });

  it('offers "Decidir" to who may approve a pending order and "Enviar al proveedor" on an approved one', async () => {
    const pending = await open(order({ status: 'PENDING_APPROVAL', canEdit: false, canSubmit: false, canCancel: false, canDecide: true }));
    expect(has(pending, 'order-decide')).toBe(true);
    expect(has(pending, 'order-send')).toBe(false);
    TestBed.resetTestingModule();
    const approved = await open(order({ status: 'APPROVED', canEdit: false, canSubmit: false, canCancel: true, canSend: true }));
    expect(has(approved, 'order-send')).toBe(true);
    expect(has(approved, 'order-decide')).toBe(false);
  });

  it('shows how a sent order went to the supplier, and the note of Management on a queried draft', async () => {
    const sent = await open(order({ status: 'SENT', canEdit: false, canSubmit: false, canCancel: false, sendVia: 'EMAIL', sentToEmail: 'ventas@andina.test' }));
    expect(text(sent)).toContain('Se envió por correo a ventas@andina.test.');
    TestBed.resetTestingModule();
    const queried = await open(order({ approval: { status: 'REJECTED', requestedAt: '2026-11-15T12:00:00.000Z', decidedAt: '2026-11-16T12:00:00.000Z', comment: 'Falta el flete' } }));
    expect(text(queried)).toContain('Gerencia observó la orden');
    expect(text(queried)).toContain('Falta el flete');
  });

  it('does not offer to send an empty draft to approval', async () => {
    const h = await open(order({ lines: [], total: '0.00', canSubmit: false }));
    expect(has(h, 'order-send-approval')).toBe(false);
    expect(has(h, 'order-edit')).toBe(true);
  });

  it('sends a draft to approval with the `updatedAt` it read and shows the new status', async () => {
    const h = await open(order());
    click(h, 'order-send-approval');
    const request = http.expectOne('/api/v1/purchasing/orders/o1/submit');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-11-14T15:00:00.000Z' });
    request.flush(
      order({
        status: 'PENDING_APPROVAL',
        canEdit: false,
        canSubmit: false,
        canCancel: false,
        approval: { status: 'PENDING', requestedAt: '2026-11-15T12:00:00.000Z', decidedAt: null, comment: null },
      }),
    );
    h.detectChanges();
    expect(root(h).querySelector('[data-testid="order-status"]')?.textContent).toContain('Por aprobar');
    expect(text(h)).toContain('Esperando a Gerencia');
    expect(has(h, 'order-send-approval')).toBe(false);
  });

  it('asks before cancelling, then shows the order as cancelled', async () => {
    const h = await open(order());
    click(h, 'order-cancel');
    expect(text(h)).toContain('¿Anular esta orden?');
    http.expectNone('/api/v1/purchasing/orders/o1/cancel');
    click(h, 'order-cancel-confirm');
    http.expectOne('/api/v1/purchasing/orders/o1/cancel').flush(order({ status: 'CANCELLED', canEdit: false, canSubmit: false, canCancel: false }));
    h.detectChanges();
    expect(root(h).querySelector('[data-testid="order-status"]')?.textContent).toContain('Anulada');
  });

  it('reloads the order and says why when somebody else moved it', async () => {
    const h = await open(order());
    click(h, 'order-send-approval');
    http.expectOne('/api/v1/purchasing/orders/o1/submit').flush({ code: 'PURCHASE_ORDER_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    http.expectOne('/api/v1/purchasing/orders/o1').flush(order({ status: 'PENDING_APPROVAL', canEdit: false, canSubmit: false }));
    h.detectChanges();
    expect(root(h).querySelector('[data-testid="order-status"]')?.textContent).toContain('Por aprobar');
  });

  it('shows the answer of Management on a rejected order and the automatic approval', async () => {
    const rejected = await open(
      order({ status: 'REJECTED', canEdit: false, canSubmit: false, canCancel: false, approval: { status: 'REJECTED', requestedAt: '2026-11-15T12:00:00.000Z', decidedAt: '2026-11-16T12:00:00.000Z', comment: 'Muy caro' } }),
    );
    expect(text(rejected)).toContain('Orden rechazada');
    expect(text(rejected)).toContain('Muy caro');
    TestBed.resetTestingModule();
    const auto = await open(order({ status: 'APPROVED', canEdit: false, canSubmit: false, autoApproved: true }));
    expect(text(auto)).toContain('Aprobada automáticamente');
  });

  it('opens the print page of the order', async () => {
    const h = await open(order());
    const open_ = jest.spyOn(window, 'open').mockImplementation(() => null);
    click(h, 'order-print');
    expect(open_).toHaveBeenCalledWith('/purchasing/orders/o1/print', '_blank', 'noopener');
    open_.mockRestore();
  });

  it('opens the edit form', async () => {
    const h = await open(order());
    click(h, 'order-edit');
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/o1/edit');
  });

  it('shows the no-permission and the error states', async () => {
    const denied = await open({ failure: { status: 403, code: 'FORBIDDEN' } });
    expect(text(denied)).toContain('No tienes permiso para ver esta orden');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'PURCHASE_ORDER_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar la orden');
    expect(text(missing)).toContain('La orden de compra ya no existe');
  });
});
