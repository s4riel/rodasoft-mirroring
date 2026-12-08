import type { Provider } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { CollectionDetail, CollectionFormContext, OpenItem, StatementResponse } from '@rodasoft/domain';

export const BASE = '/api/v1/accounting';
export const COLLECTOR = ['accounting.receivables.view', 'accounting.receivables.collect'];
export const VIEWER = ['accounting.receivables.view'];

/** A route that carries the given params, for the pages that read their ids from the snapshot. */
export const routeWith = (params: Record<string, string>): Provider => ({ provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params) } } });

export const item = (over: Partial<OpenItem> = {}): OpenItem => ({
  id: 'p1',
  kind: 'SALE',
  documentNumber: 'V-0001',
  date: '2026-11-01',
  dueDate: '2026-12-01',
  status: 'COMPLETED',
  amount: '100.00',
  creditReduction: '0.00',
  allocated: '0.00',
  owed: '100.00',
  ...over,
});

export const formContext = (over: Partial<CollectionFormContext> = {}): CollectionFormContext => ({
  customer: { id: 'c1', code: 'CL-0001', name: 'Ferretería Sol' },
  openItems: [item({ id: 'p1', documentNumber: 'V-0001', dueDate: '2026-12-01', owed: '100.00' }), item({ id: 'p2', documentNumber: 'V-0002', dueDate: '2026-12-10', owed: '50.00' })],
  storeCredit: '30.00',
  accounts: [{ id: 'b1', name: 'Cuenta corriente', bankName: 'Banco Unión' }],
  shift: { id: 's1', number: 'T-0001', registerName: 'Caja 1' },
  allowPartial: true,
  ...over,
});

export const collection = (over: Partial<CollectionDetail> = {}): CollectionDetail => ({
  id: 'col1',
  number: 'CB-0001',
  customer: { id: 'c1', code: 'CL-0001', name: 'Ferretería Sol' },
  date: '2026-12-07',
  total: '60.00',
  status: 'REGISTERED',
  tenders: [{ method: 'CASH', amount: '60.00', reference: null, account: null }],
  allocations: [{ kind: 'SALE', documentNumber: 'V-0001', amount: '60.00' }],
  shift: { id: 's1', number: 'T-0001' },
  entry: null,
  cancelReason: null,
  cancelledAt: null,
  createdBy: 'Ana',
  createdAt: '2026-12-07T15:00:00.000Z',
  updatedAt: '2026-12-07T15:00:00.000Z',
  canCancel: true,
  ...over,
});

export const statement = (over: Partial<StatementResponse> = {}): StatementResponse => ({
  customer: { id: 'c1', code: 'CL-0001', name: 'Ferretería Sol', email: 'sol@example.com', nit: null },
  statement: {
    from: null,
    to: '2026-12-07',
    openingBalance: '0.00',
    openingStoreCredit: '0.00',
    lines: [{ kind: 'SALE', id: 'p1', number: 'V-0001', date: '2026-11-01', detail: null, charge: '100.00', payment: '0.00', storeCredit: '0.00', balance: '100.00', storeCreditBalance: '0.00' }],
    closingBalance: '100.00',
    closingStoreCredit: '0.00',
    totalCharges: '100.00',
    totalPayments: '0.00',
  },
  balance: '100.00',
  overdue: '100.00',
  storeCredit: '30.00',
  ...over,
});
