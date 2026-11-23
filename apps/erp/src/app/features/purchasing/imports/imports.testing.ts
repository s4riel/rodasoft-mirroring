import type { ApportionmentPreview, ImportFileDetail } from '@rodasoft/domain';

/** An import file as the API returns it, for the specs of the import screens (HU-COM-15, 16, 04, 17). */
export const importFile = (over: Partial<ImportFileDetail> = {}): ImportFileDetail => ({
  id: 'f1',
  number: 'IMP-007',
  status: 'IN_CUSTOMS',
  order: { id: 'o1', number: 'OC-0032', status: 'IN_IMPORT' },
  supplier: { id: 's1', name: 'SKF Sweden' },
  currency: 'USD',
  exchangeRate: '6.9600',
  dui: null,
  customsAgent: null,
  fobTotal: '6200.00',
  items: [
    { id: 'it1', productId: 'p1', code: '6205-2RS', name: 'Rodamiento 6205', quantity: 10, received: 10, fobUnit: '400.0000', fobTotal: '4000.00', weightKg: '2.000', state: 'RECEIVED', expensesBob: null, finalUnitCost: null },
    { id: 'it2', productId: 'p2', code: '6204-2RS', name: 'Rodamiento 6204', quantity: 11, received: 4, fobUnit: '200.0000', fobTotal: '2200.00', weightKg: '1.500', state: 'PENDING', expensesBob: null, finalUnitCost: null },
  ],
  costs: [],
  summary: { lines: [], fobBob: '43152.00', expensesBob: '0.00', totalBob: '43152.00', expensesOverFob: '0.000000' },
  costStatus: 'PENDING',
  receipts: [{ id: 'r1', number: 'RC-0013', status: 'PARTIAL' }],
  timeline: [
    { key: 'ORDERED', state: 'done', date: '2026-11-01', note: null },
    { key: 'SHIPPED', state: 'done', date: '2026-11-05', note: null },
    { key: 'IN_CUSTOMS', state: 'current', date: '2026-11-10', note: 'DUI pendiente' },
    { key: 'RECEIVED', state: 'pending', date: null, note: null },
    { key: 'CLOSED', state: 'pending', date: null, note: null },
  ],
  basis: null,
  scope: null,
  factor: null,
  costDecision: null,
  comment: null,
  createdAt: '2026-11-01T15:00:00.000Z',
  updatedAt: '2026-11-10T15:00:00.000Z',
  canShip: false,
  canArrive: false,
  canCancel: false,
  canEditCosts: true,
  canConfirm: true,
  ...over,
});

export const preview = (over: Partial<ApportionmentPreview> = {}): ApportionmentPreview => ({
  basis: 'FOB_VALUE',
  scope: 'ALL_PRODUCTS',
  branch: { id: 'b1', name: 'Huayna Kapac' },
  items: [
    { id: 'it1', productId: 'p1', quantity: 10, fobUnitBob: '2784.0000', fobTotalBob: '27840.00', expensesBob: '6678.00', finalUnitCost: '3451.8000', code: '6205-2RS', name: 'Rodamiento 6205', received: 10, currentCost: '3000.0000', stock: 14, newAverage: '3300.1234' },
    { id: 'it2', productId: 'p2', quantity: 11, fobUnitBob: '1392.0000', fobTotalBob: '15312.00', expensesBob: '3669.32', finalUnitCost: '1725.6655', code: '6204-2RS', name: 'Rodamiento 6204', received: 4, currentCost: '1500.0000', stock: 6, newAverage: '1600.5000' },
  ],
  fobBob: '43152.00',
  expensesBob: '10347.32',
  factor: '0.239788',
  canViewCosts: true,
  ...over,
});
