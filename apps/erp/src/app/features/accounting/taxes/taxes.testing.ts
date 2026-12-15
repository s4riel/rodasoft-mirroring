import type { TaxCalendarItem, TaxCalendarResponse, TaxReturnDetail } from '@rodasoft/domain';

export const BASE = '/api/v1/accounting';
export const MANAGER = ['accounting.taxes.view', 'accounting.taxes.manage'];
export const VIEWER = ['accounting.taxes.view'];

export const calendarItem = (over: Partial<TaxCalendarItem> = {}): TaxCalendarItem => ({
  form: 'F200',
  period: '2026-11',
  dueDate: '2026-12-14',
  status: 'DRAFT',
  state: 'DUE_SOON',
  days: 1,
  amountToPay: null,
  orderNumber: null,
  ...over,
});

export const calendar = (items: TaxCalendarItem[] = [calendarItem()]): TaxCalendarResponse => ({ year: 2026, today: '2026-12-13', nitDigit: 1, items, upcoming: items.slice(0, 3) });

export const taxReturn = (over: Partial<TaxReturnDetail> = {}): TaxReturnDetail => ({
  id: 'r1',
  form: 'F200',
  period: '2026-11',
  status: 'DRAFT',
  dueDate: '2026-12-14',
  figures: { fiscalDebit: '1300.00', vatCredit: '260.00', carryForwardIn: '0.00', toPay: '1040.00' },
  adjustments: [],
  amountToPay: '1040.00',
  carryForward: '0.00',
  orderNumber: null,
  filedAt: null,
  paidAt: null,
  paidDate: null,
  paidAmount: null,
  paymentAccount: null,
  reopenReason: null,
  provisionAmount: null,
  entries: { filing: null, payment: null, provision: null },
  blockers: [],
  warnings: [],
  canEdit: true,
  canProvision: false,
  canFile: true,
  canPay: false,
  canReopen: false,
  updatedAt: '2026-12-13T10:00:00.000Z',
  ...over,
});
