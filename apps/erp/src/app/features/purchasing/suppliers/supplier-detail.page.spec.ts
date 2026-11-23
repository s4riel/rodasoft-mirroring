import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SupplierDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { SupplierDetailPage } from './supplier-detail.page';

@Component({ template: '' })
class StubPage {}

const detail = (over: Partial<SupplierDetail> = {}): SupplierDetail => ({
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'VERIFIED',
  nitVerifiedAt: '2026-11-02T15:00:00.000Z',
  nitVerifiedBy: 'Ana Rojas',
  country: null,
  paymentTermDays: 30,
  advancePercent: null,
  termLabel: '30 días',
  address: 'Av. Blanco Galindo km 4',
  phone: '4 4400100',
  email: 'ventas@andina.demo',
  contactName: 'Luis Peña',
  categories: ['Rodamientos', 'Retenes'],
  notes: null,
  status: 'ACTIVE',
  createdAt: '2026-01-10T12:00:00.000Z',
  createdBy: 'Ana Rojas',
  updatedAt: '2026-11-05T12:00:00.000Z',
  updatedBy: 'Carlos Mena',
  hasPurchases: true,
  kpis: {
    year: 2026,
    purchasesYear: { BOB: '12000.00', USD: '3100.00' },
    balance: '0.00',
    nextDueDate: null,
    lastPurchase: { number: 'OC-0033', date: '2026-11-10T12:00:00.000Z', currency: 'BOB', total: '4800.00' },
  },
  balanceSplit: { invoices: '0.00', creditNotes: '0.00', advances: '0.00' },
  recentPayments: [],
  recentOrders: [{ id: 'o1', number: 'OC-0033', createdAt: '2026-11-10T12:00:00.000Z', currency: 'BOB', total: '4800.00', status: 'PENDING_APPROVAL' }],
  documents: [{ id: 'd1', kind: 'CONTRACT', name: 'contrato.pdf', sizeBytes: 345_000, uploadedAt: '2026-03-01T12:00:00.000Z' }],
  ...over,
});

describe('SupplierDetailPage', () => {
  let http: HttpTestingController;

  async function open(body: SupplierDetail | { failure: { status: number; code: string } }, granted = ['purchasing.suppliers.view', 'purchasing.suppliers.manage', 'purchasing.orders.create']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/suppliers/:id', component: SupplierDetailPage },
          { path: 'purchasing/suppliers/:id/edit', component: StubPage },
          { path: 'purchasing/suppliers', component: StubPage },
          { path: 'purchasing/orders/new', component: StubPage },
          { path: 'purchasing/orders/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/suppliers/s1', SupplierDetailPage);
    const request = http.expectOne('/api/v1/purchasing/suppliers/s1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => root(h).textContent ?? '';
  const click = (h: RouterTestingHarness, testId: string) => {
    (root(h).querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('shows the name, status, code, origin, currency and since when', async () => {
    const h = await open(detail());
    expect(text(h)).toContain('Distribuidora Andina');
    expect(root(h).querySelector('[data-testid="supplier-status"]')?.textContent).toContain('Activo');
    expect(root(h).querySelector('[data-testid="supplier-code"]')?.textContent).toBe('PR-001');
    expect(text(h)).toContain('Nacional · Bs');
    expect(text(h)).toContain('Proveedor desde');
    expect(text(h)).toContain('10/01/2026');
  });

  it('shows the indicators: purchases of the year per currency, balance with its due date and the last purchase', async () => {
    const h = await open(detail());
    expect(root(h).querySelector('[data-testid="kpi-purchases"]')?.textContent).toContain('Bs 12.000,00 · USD 3.100,00');
    expect(text(h)).toContain('Compras de 2026');
    expect(text(h)).toContain('Saldo por pagar');
    expect(text(h)).toContain('Sin vencimientos');
    expect(text(h)).toContain('OC-0033 · Bs 4.800,00');
  });

  it('shows the tax data, the terms, the balance split, the documents and who created and edited it', async () => {
    const h = await open(detail());
    expect(text(h)).toContain('Datos tributarios');
    expect(text(h)).toContain('1020304110');
    expect(text(h)).toContain('Ana Rojas');
    expect(text(h)).toContain('Condiciones de compra');
    expect(text(h)).toContain('Facturas');
    expect(text(h)).toContain('Notas de crédito');
    expect(text(h)).toContain('Anticipos');
    expect(text(h)).toContain('contrato.pdf');
    expect(text(h)).toContain('337 KB');
    expect(text(h)).toContain('Carlos Mena');
  });

  it('has the tabs of the design: the orders of the supplier and an empty payments tab', async () => {
    const h = await open(detail());
    const tabs = Array.from(root(h).querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim());
    expect(tabs).toEqual(['Datos', 'Órdenes y facturas', 'Pagos']);
    (root(h).querySelectorAll('[role="tab"]')[1] as HTMLElement).click();
    h.detectChanges();
    expect(text(h)).toContain('OC-0033');
    expect(text(h)).toContain('Por aprobar');
    (root(h).querySelectorAll('[role="tab"]')[2] as HTMLElement).click();
    h.detectChanges();
    expect(text(h)).toContain('Aún no hay pagos');
  });

  it('warns about an observed NIT and offers to verify it again', async () => {
    const h = await open(detail({ nitStatus: 'OBSERVED', nitVerifiedAt: null, nitVerifiedBy: null }));
    expect(text(h)).toContain('NIT observado');
    click(h, 'supplier-verify-nit');
    http.expectOne('/api/v1/purchasing/suppliers/s1/verify-nit').flush(detail());
    h.detectChanges();
    expect(text(h)).not.toContain('Verificar de nuevo');
  });

  it('shows a foreign supplier without NIT and with its country', async () => {
    const h = await open(detail({ origin: 'FOREIGN', currency: 'USD', nit: null, nitStatus: 'NOT_APPLICABLE', nitVerifiedAt: null, nitVerifiedBy: null, country: { id: 'c', code: 'SE', name: 'Suecia' }, termLabel: '50 % anticipo' }));
    expect(text(h)).toContain('Exterior · USD');
    expect(text(h)).toContain('Sin NIT (exterior)');
    expect(text(h)).toContain('Suecia');
    expect(text(h)).toContain('USD 0,00');
  });

  it('opens the edit form and a new order with this supplier', async () => {
    const h = await open(detail());
    click(h, 'supplier-edit');
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/suppliers/s1/edit');
  });

  it('opens a new order with the supplier selected, only for who creates orders and only while it is active', async () => {
    const h = await open(detail());
    click(h, 'supplier-new-order');
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/orders/new?supplierId=s1');
    TestBed.resetTestingModule();
    const viewer = await open(detail(), ['purchasing.suppliers.view']);
    expect(root(viewer).querySelector('[data-testid="supplier-new-order"]')).toBeNull();
    expect(root(viewer).querySelector('[data-testid="supplier-edit"]')).toBeNull();
    TestBed.resetTestingModule();
    const inactive = await open(detail({ status: 'INACTIVE' }));
    expect(root(inactive).querySelector('[data-testid="supplier-new-order"]')).toBeNull();
    expect(text(inactive)).toContain('Proveedor inactivo');
  });

  it('deactivates and reactivates a supplier', async () => {
    const h = await open(detail());
    click(h, 'supplier-toggle-status');
    http.expectOne('/api/v1/purchasing/suppliers/s1/deactivate').flush(detail({ status: 'INACTIVE' }));
    h.detectChanges();
    expect(root(h).querySelector('[data-testid="supplier-status"]')?.textContent).toContain('Inactivo');
    click(h, 'supplier-toggle-status');
    http.expectOne('/api/v1/purchasing/suppliers/s1/reactivate').flush(detail());
    h.detectChanges();
    expect(root(h).querySelector('[data-testid="supplier-status"]')?.textContent).toContain('Activo');
  });

  it('never offers to delete a supplier with purchases, and deletes one without after a confirmation', async () => {
    const used = await open(detail({ hasPurchases: true }));
    expect(root(used).querySelector('[data-testid="supplier-delete"]')).toBeNull();
    expect(text(used)).toContain('Tiene compras: no se elimina, solo se desactiva.');
    TestBed.resetTestingModule();
    const lonely = await open(detail({ hasPurchases: false, recentOrders: [] }));
    click(lonely, 'supplier-delete');
    expect(text(lonely)).toContain('¿Eliminar este proveedor?');
    click(lonely, 'supplier-delete-confirm');
    http.expectOne('/api/v1/purchasing/suppliers/s1').flush(null, { status: 204, statusText: 'No Content' });
    await lonely.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/suppliers');
  });

  it('removes a document', async () => {
    const h = await open(detail());
    (root(h).querySelector('button[aria-label="Quitar contrato.pdf"]') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/suppliers/s1/documents/d1').flush(null, { status: 204, statusText: 'No Content' });
    h.detectChanges();
    expect(text(h)).not.toContain('contrato.pdf');
    expect(root(h).querySelector('[data-testid="supplier-no-documents"]')).not.toBeNull();
  });

  it('hides the upload zone from who only views suppliers', async () => {
    const manager = await open(detail());
    expect(root(manager).querySelector('rs-file-dropzone')).not.toBeNull();
    TestBed.resetTestingModule();
    const viewer = await open(detail(), ['purchasing.suppliers.view']);
    expect(root(viewer).querySelector('rs-file-dropzone')).toBeNull();
  });

  it('shows the no-permission and the error states', async () => {
    const denied = await open({ failure: { status: 403, code: 'FORBIDDEN' } });
    expect(text(denied)).toContain('No tienes permiso para ver este proveedor');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'SUPPLIER_NOT_FOUND' } });
    expect(text(missing)).toContain('No pudimos cargar el proveedor');
    expect(text(missing)).toContain('El proveedor ya no existe');
  });
});
