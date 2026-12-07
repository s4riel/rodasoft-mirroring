import type { AccountingPeriodItem, FiscalYearItem, LedgerResponse, LedgerRow, TrialBalanceResponse } from '@rodasoft/domain';

export const READER = ['accounting.reports.view', 'accounting.entries.view'];
export const REPORTS_ONLY = ['accounting.reports.view'];

export const ledgerRow = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  entryId: 'e1',
  entryNumber: 'I-2026-0001',
  date: '2026-03-05',
  gloss: 'Venta V-0012',
  accountCode: '1.1.1.01',
  accountName: 'Caja',
  partyName: null,
  debit: '200.00',
  credit: '0.00',
  balance: '1200.00',
  source: null,
  ...over,
});

export const ledgerResponse = (over: Partial<LedgerResponse> = {}): LedgerResponse => ({
  account: { id: 'a1', code: '1.1.1.01', name: 'Caja', type: 'ASSET', nature: 'DEBIT', isPostable: true },
  from: '2026-01-01',
  to: '2026-12-31',
  openingBalance: '1000.00',
  items: [ledgerRow(), ledgerRow({ entryId: 'e2', entryNumber: 'E-2026-0002', gloss: 'Pago de alquiler', debit: '0.00', credit: '300.00', balance: '900.00' })],
  total: 2,
  page: 1,
  pageSize: 50,
  totals: { debit: '200.00', credit: '300.00' },
  closingBalance: '900.00',
  ...over,
});

export const fiscalYear = (over: Partial<FiscalYearItem> = {}): FiscalYearItem => ({
  id: 'fy1',
  year: 2026,
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  status: 'OPEN',
  closedAt: null,
  closedByName: null,
  ...over,
});

export const periods = (): AccountingPeriodItem[] =>
  Array.from({ length: 12 }, (_, i) => {
    const month = String(i + 1).padStart(2, '0');
    return {
      id: `p${month}`,
      period: `2026-${month}`,
      startDate: `2026-${month}-01`,
      endDate: `2026-${month}-28`,
      status: 'OPEN' as const,
      closedAt: null,
      closedByName: null,
      reopenedAt: null,
      reopenedByName: null,
      reopenReason: null,
    };
  });

export const trialBalance = (over: Partial<TrialBalanceResponse> = {}): TrialBalanceResponse => ({
  fiscalYear: 2026,
  fromPeriod: '2026-01',
  toPeriod: '2026-12',
  from: '2026-01-01',
  to: '2026-12-31',
  level: 5,
  rows: [
    { accountId: 'a1', code: '1', name: 'ACTIVO', level: 1, parentId: null, isPostable: false, debit: '1000.00', credit: '0.00', debtor: '1000.00', creditor: '0.00', hasMovement: true },
    { accountId: 'a11', code: '1.1', name: 'Caja', level: 2, parentId: 'a1', isPostable: true, debit: '1000.00', credit: '0.00', debtor: '1000.00', creditor: '0.00', hasMovement: true },
    { accountId: 'a3', code: '3', name: 'PATRIMONIO', level: 1, parentId: null, isPostable: true, debit: '0.00', credit: '1000.00', debtor: '0.00', creditor: '1000.00', hasMovement: true },
  ],
  totals: { debit: '1000.00', credit: '1000.00', debtor: '1000.00', creditor: '1000.00' },
  balanced: true,
  draft: false,
  ...over,
});
