import type { PurchaseOrderListItem, SupplierListItem } from '@rodasoft/domain';
import {
  approvalLabel,
  formatDay,
  formatFileSize,
  formatMoney,
  identificationOf,
  ORDER_STATUS_OPTIONS,
  parseCondition,
  parseCurrency,
  parseOrderStatus,
  parseOrigin,
  purchasingMessage,
  toOrderRow,
  toOrderTotals,
  toSupplierRow,
  toSupplierTotals,
  toTimelineSteps,
} from './purchasing-format';

const supplier: SupplierListItem = {
  id: 's1',
  code: 'PR-001',
  name: 'Distribuidora Andina',
  origin: 'DOMESTIC',
  currency: 'BOB',
  nit: '1020304110',
  nitStatus: 'OBSERVED',
  status: 'ACTIVE',
  purchasesCount: 3,
  balance: '2500.00',
  termLabel: '30 días',
};

describe('purchasing format', () => {
  it('prints each amount with the symbol of its own currency', () => {
    expect(formatMoney('1280.00', 'BOB')).toBe('Bs 1.280,00');
    expect(formatMoney('3100.50', 'USD')).toBe('USD 3.100,50');
  });

  it('prints days, sizes and the identification of a supplier', () => {
    expect(formatDay('2026-11-14')).toBe('14/11/2026');
    expect(formatDay('2026-11-14T10:00:00.000Z')).toBe('14/11/2026');
    expect(formatFileSize(340 * 1024)).toBe('340 KB');
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1,5 MB');
    expect(identificationOf({ nit: '1020304110' })).toBe('1020304110');
    expect(identificationOf({ nit: null })).toBe('Sin NIT (exterior)');
  });

  it('reads the filters of the URL and drops what is not one of them', () => {
    expect(parseOrigin('FOREIGN')).toBe('FOREIGN');
    expect(parseOrigin('MARS')).toBeNull();
    expect(parseCurrency('USD')).toBe('USD');
    expect(parseCurrency('EUR')).toBeNull();
    expect(parseCondition('ADVANCE')).toBe('ADVANCE');
    expect(parseCondition('30')).toBe('30');
    expect(parseCondition('7')).toBeNull();
    expect(parseOrderStatus('PENDING_APPROVAL')).toBe('PENDING_APPROVAL');
    expect(parseOrderStatus('toString')).toBeNull();
    expect(parseOrderStatus(null)).toBeNull();
  });

  it('offers every status of an order in the filter', () => {
    expect(ORDER_STATUS_OPTIONS.map((option) => option.label)).toEqual([
      'Borrador',
      'Por aprobar',
      'Aprobada',
      'Enviada al proveedor',
      'Parcialmente recibida',
      'Recibida',
      'Facturada',
      'En importación',
      'Rechazada',
      'Anulada',
    ]);
  });

  it('builds the row of the supplier list with the origin and the currency together', () => {
    const row = toSupplierRow(supplier);
    expect(row.cells).toMatchObject({ code: 'PR-001', supplier: 'Distribuidora Andina', origin: 'Nacional · Bs', purchases: 3, balance: 'Bs 2.500,00', term: '30 días' });
    expect(toSupplierRow({ ...supplier, origin: 'FOREIGN', currency: 'USD', balance: '10.00' }).cells['origin']).toBe('Exterior · USD');
  });

  it('shows what is owed in the other currency next to the balance, never added', () => {
    expect(toSupplierRow({ ...supplier, otherBalance: '300.00' }).cells['balance']).toBe('Bs 2.500,00 · USD 300,00');
    expect(toSupplierRow({ ...supplier, otherBalance: '0.00' }).cells['balance']).toBe('Bs 2.500,00');
  });

  it('shows the total of each currency apart in the footers', () => {
    expect(toSupplierTotals(2, { BOB: '6000.00', USD: '3100.00' })).toMatchObject({ supplier: '2 proveedores', balance: 'Bs 6.000,00 · USD 3.100,00' });
    expect(toSupplierTotals(1, { BOB: '0.00', USD: '0.00' })).toMatchObject({ supplier: '1 proveedor', balance: 'Bs 0,00' });
    expect(toOrderTotals(3, { BOB: '0.00', USD: '125.00' })).toMatchObject({ supplier: '3 órdenes', total: 'USD 125,00' });
  });

  it('builds the row of the order list', () => {
    const order: PurchaseOrderListItem = {
      id: 'o1',
      number: 'OC-0034',
      supplierId: 's1',
      supplierName: 'SKF',
      currency: 'USD',
      createdAt: '2026-11-14T15:00:00.000Z',
      itemsCount: 12,
      total: '3100.00',
      status: 'PENDING_APPROVAL',
    };
    expect(toOrderRow(order).cells).toMatchObject({
      number: 'OC-0034',
      supplier: 'SKF',
      date: '14/11/2026',
      items: 12,
      total: 'USD 3.100,00',
      status: { label: 'Por aprobar', status: 'warning' },
    });
  });

  it('draws the timeline with the Spanish names of the steps and a dash for what did not happen', () => {
    const steps = toTimelineSteps([
      { key: 'DRAFT', state: 'done', date: '2026-11-10' },
      { key: 'PENDING_APPROVAL', state: 'warning', date: '2026-11-11' },
      { key: 'APPROVED', state: 'pending', date: null },
    ]);
    expect(steps).toEqual([
      { label: 'Borrador', caption: '10/11/2026', state: 'done', stateLabel: 'Completado' },
      { label: 'Por aprobar', caption: '11/11/2026', state: 'warning', stateLabel: 'Detenido' },
      { label: 'Aprobada', caption: '—', state: 'pending', stateLabel: 'Pendiente' },
    ]);
  });

  it('reads the approval of an order', () => {
    expect(approvalLabel({ status: 'DRAFT', approval: null, autoApproved: false })).toBe('Sin enviar a aprobación');
    expect(approvalLabel({ status: 'PENDING_APPROVAL', approval: { status: 'PENDING' }, autoApproved: false })).toBe('Esperando a Gerencia');
    expect(approvalLabel({ status: 'APPROVED', approval: null, autoApproved: true })).toBe('Aprobada automáticamente');
    expect(approvalLabel({ status: 'REJECTED', approval: { status: 'REJECTED' }, autoApproved: false })).toBe('Rechazada');
  });

  it('says the error of an order in its own words, and falls back to the shared ones and to the API text', () => {
    expect(purchasingMessage({ code: 'INVALID_TRANSITION', message: 'x' })).toBe('La orden cambió de estado. Actualiza la pantalla.');
    expect(purchasingMessage({ code: 'SUPPLIER_NIT_DUPLICATE', message: 'x' })).toBe('Ya existe otro proveedor con este NIT.');
    expect(purchasingMessage({ code: 'SOMETHING_NEW', message: 'English text' })).toBe('English text');
  });
});
