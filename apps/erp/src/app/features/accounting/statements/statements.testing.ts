import type { BalanceSheetResponse, CashFlowResponse, EquityChangesResponse, IncomeStatementResponse, LegalBooksResponse, StatementAmount } from '@rodasoft/domain';

export const REPORTS = ['accounting.reports.view'];

export const amount = (current: string, previous: string | null = null): StatementAmount => ({
  current,
  previous,
  variation: previous === null ? null : (Number(current) - Number(previous)).toFixed(2),
  variationPct: null,
});

export const balanceSheet = (over: Partial<BalanceSheetResponse> = {}): BalanceSheetResponse => ({
  date: '2026-12-31',
  previousDate: '2025-12-31',
  fiscalYear: 2026,
  fiscalYearStart: '2026-01-01',
  level: 5,
  rows: [
    { accountId: 'a1', code: '1', name: 'ACTIVO', level: 1, parentId: null, type: 'ASSET', isPostable: false, computed: false, ...amount('1500.00', '1000.00') },
    { accountId: 'a111', code: '1.1.1.01', name: 'Caja', level: 4, parentId: 'a1', type: 'ASSET', isPostable: true, computed: false, ...amount('1500.00', '1000.00') },
    { accountId: 'a3', code: '3', name: 'PATRIMONIO', level: 1, parentId: null, type: 'EQUITY', isPostable: false, computed: false, ...amount('1500.00', '1000.00') },
    { accountId: null, code: '', name: 'Resultado de la gestión (calculado)', level: 3, parentId: 'a3', type: 'EQUITY', isPostable: false, computed: true, ...amount('500.00', '0.00') },
  ],
  totals: { assets: amount('1500.00', '1000.00'), liabilities: amount('0.00', '0.00'), equity: amount('1500.00', '1000.00'), liabilitiesAndEquity: amount('1500.00', '1000.00') },
  resultOfYear: amount('500.00', '0.00'),
  resultOfPriorYears: amount('0.00', '0.00'),
  balanced: true,
  draft: false,
  ...over,
});

export const incomeStatement = (over: Partial<IncomeStatementResponse> = {}): IncomeStatementResponse => ({
  from: '2026-01-01',
  to: '2026-12-31',
  previousFrom: '2025-01-01',
  previousTo: '2025-12-31',
  fiscalYear: 2026,
  level: 5,
  costCenter: null,
  sections: [
    {
      section: 'SALES',
      label: 'Ventas',
      rows: [{ accountId: 'i1', code: '4.1.1.01', name: 'Ventas de mercaderías', level: 4, parentId: null, type: 'INCOME', isPostable: true, computed: false, ...amount('1000.00', '800.00') }],
      total: amount('1000.00', '800.00'),
    },
    {
      section: 'OPERATING_EXPENSE',
      label: 'Gastos operativos',
      rows: [{ accountId: 'x1', code: '5.2.1.01', name: 'Sueldos', level: 4, parentId: null, type: 'EXPENSE', isPostable: true, computed: false, ...amount('500.00', '400.00') }],
      total: amount('500.00', '400.00'),
    },
  ],
  subtotals: {
    netSales: amount('1000.00', '800.00'),
    grossProfit: amount('1000.00', '800.00'),
    operatingResult: amount('500.00', '400.00'),
    resultBeforeTax: amount('500.00', '400.00'),
    netResult: amount('500.00', '400.00'),
  },
  unclassified: [],
  untaggedResult: null,
  draft: false,
  ...over,
});

export const equityChanges = (over: Partial<EquityChangesResponse> = {}): EquityChangesResponse => ({
  fiscalYear: 2026,
  from: '2026-01-01',
  to: '2026-12-31',
  columns: [
    { key: 'cap', code: '3.1.1', name: 'Capital social' },
    { key: 'res', code: '3.2.2', name: 'Resultado de la gestión' },
  ],
  rows: [
    { key: 'OPENING', label: 'Saldo inicial', cells: ['1000.00', '0.00'], total: '1000.00' },
    { key: 'RESULT', label: 'Resultado de la gestión', cells: ['0.00', '500.00'], total: '500.00' },
    { key: 'CLOSING', label: 'Saldo final', cells: ['1000.00', '500.00'], total: '1500.00' },
  ],
  balanced: true,
  draft: false,
  ...over,
});

export const cashFlow = (over: Partial<CashFlowResponse> = {}): CashFlowResponse => ({
  fiscalYear: 2026,
  from: '2026-01-01',
  to: '2026-12-31',
  netResult: '500.00',
  adjustments: { lines: [], total: '0.00' },
  workingCapital: { lines: [{ accountId: 'w1', code: '1.1.2.01', name: 'Cuentas por cobrar', amount: '-200.00' }], total: '-200.00' },
  operatingTotal: '300.00',
  investing: { lines: [], total: '0.00' },
  financing: { lines: [{ accountId: 'f1', code: '3.1.1.01', name: 'Capital pagado', amount: '200.00' }], total: '200.00' },
  netChange: '500.00',
  cashStart: '1000.00',
  cashEnd: '1500.00',
  cashChange: '500.00',
  difference: '0.00',
  unclassified: [],
  draft: false,
  ...over,
});

export const legalBooks = (over: Partial<LegalBooksResponse> = {}): LegalBooksResponse => ({
  fiscalYear: { id: 'fy1', year: 2026, from: '2026-01-01', to: '2026-12-31' },
  draft: false,
  missingSignatures: [],
  books: [
    {
      book: 'JOURNAL',
      lastExport: { id: 'x1', book: 'JOURNAL', firstFolio: 1, lastFolio: 4, pageCount: 4, draft: false, generatedBy: 'Ana', createdAt: '2026-12-05T15:00:00.000Z' },
      suggestedFirstFolio: 5,
      continuesFrom: { folio: 4, fiscalYear: 2025 },
      history: [{ id: 'x1', book: 'JOURNAL', firstFolio: 1, lastFolio: 4, pageCount: 4, draft: false, generatedBy: 'Ana', createdAt: '2026-12-05T15:00:00.000Z' }],
    },
    { book: 'LEDGER', lastExport: null, suggestedFirstFolio: 1, continuesFrom: null, history: [] },
    { book: 'INVENTORY_BALANCES', lastExport: null, suggestedFirstFolio: 1, continuesFrom: null, history: [] },
  ],
  ...over,
});
