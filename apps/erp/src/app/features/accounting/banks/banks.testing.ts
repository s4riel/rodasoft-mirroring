import type { BankReconciliationDetail, BankAccountRow, BankAccountsResponse, BankLedgerResponse, BankMovementRow, StatementPreview, StatementRow } from '@rodasoft/domain';

export const BASE = '/api/v1/accounting';
export const MANAGER = ['accounting.banks.view', 'accounting.banks.manage'];
export const VIEWER = ['accounting.banks.view'];

export const bank = (over: Partial<BankAccountRow> = {}): BankAccountRow => ({
  id: 'b1',
  name: 'Cuenta Unión',
  bankName: 'Banco Unión',
  accountNumber: '10000123',
  currency: 'BOB',
  status: 'ACTIVE',
  ledgerAccount: { id: 'l1', code: '1.1.1.02', name: 'Bancos moneda nacional' },
  posMethods: ['QR'],
  bookBalance: '1500.00',
  lastReconciledPeriod: '2026-10',
  hasTemplate: false,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

export const banksResponse = (items: BankAccountRow[] = [bank()]): BankAccountsResponse => ({ items, ledgerOptions: [{ id: 'l1', code: '1.1.1.02', name: 'Bancos moneda nacional' }] });

export const movement = (over: Partial<BankMovementRow> = {}): BankMovementRow => ({
  id: 'm1',
  number: 'MB-0001',
  type: 'DEPOSIT',
  date: '2026-12-05',
  bankAccount: { id: 'b1', name: 'Cuenta Unión', currency: 'BOB' },
  counterBankAccount: null,
  amount: '300.00',
  currency: 'BOB',
  gloss: 'Depósito de caja',
  reference: null,
  status: 'REGISTERED',
  booked: true,
  ...over,
});

export const ledger = (over: Partial<BankLedgerResponse> = {}): BankLedgerResponse => ({
  account: bank(),
  from: null,
  to: null,
  openingBalance: '1200.00',
  rows: [{ lineId: 'ln1', date: '2026-12-05', entryId: 'e1', entryNumber: 'T-2026-0001', gloss: 'Depósito de caja', debit: '300.00', credit: '0.00', balance: '1500.00', matched: false }],
  closingBalance: '1500.00',
  untaggedCount: 0,
  ...over,
});

export const statementRow = (over: Partial<StatementRow> = {}): StatementRow => ({
  id: 's1',
  bankAccount: { id: 'b1', name: 'Cuenta Unión' },
  period: '2026-12',
  fileName: 'extracto-diciembre.csv',
  openingBalance: '1200.00',
  closingBalance: '1500.00',
  lineCount: 2,
  importedAt: '2026-12-08T10:00:00.000Z',
  importedBy: 'Ana',
  matchedCount: 0,
  ...over,
});

export const preview = (over: Partial<StatementPreview> = {}): StatementPreview => ({
  fileName: 'extracto.csv',
  sample: [['Fecha', 'Descripción', 'Importe'], ['05/12/2026', 'Depósito', '300,00']],
  template: null,
  lines: [
    { row: 2, date: '2026-12-05', description: 'Depósito', reference: null, amount: '300.00', balance: null, fingerprint: 'f1', duplicate: false },
    { row: 3, date: '2026-12-06', description: 'Comisión', reference: null, amount: '-5.00', balance: null, fingerprint: 'f2', duplicate: true },
  ],
  errors: [],
  duplicateCount: 1,
  newCount: 1,
  openingBalance: '1200.00',
  openingLocked: false,
  closingBalance: '1500.00',
  periods: ['2026-12'],
  balanceCheck: { ok: true, expectedClosing: '1500.00', difference: '0.00' },
  ...over,
});

export const RECONCILER = ['accounting.banks.view', 'accounting.banks.manage', 'accounting.banks.reconcile'];

export const recon = (over: Partial<BankReconciliationDetail> = {}): BankReconciliationDetail => ({
  account: { id: 'b1', name: 'Cuenta Unión', currency: 'BOB' },
  period: '2026-12',
  status: 'OPEN',
  started: true,
  suggestedOpening: null,
  statementLines: [
    { id: 's1', statementId: 'st1', date: '2026-12-05', description: 'Depósito', reference: 'D1', amount: '300.00', groupId: null, voucher: null },
    { id: 's2', statementId: 'st1', date: '2026-12-06', description: 'Comisión', reference: null, amount: '-5.00', groupId: null, voucher: null },
  ],
  bookLines: [{ lineId: 'j1', date: '2026-12-05', entryId: 'e1', entryNumber: 'T-2026-0001', gloss: 'Depósito de caja', amount: '300.00', reference: 'D1', groupId: null }],
  groups: [],
  suggestions: [{ statementLineIds: ['s1'], journalLineIds: ['j1'], basis: 'EXACT', confidence: 'HIGH' }],
  summary: {
    statementBalance: '295.00',
    bookBalance: '300.00',
    unmatchedBookNet: '300.00',
    unmatchedStatementNet: '295.00',
    adjustedStatement: '595.00',
    adjustedBook: '595.00',
    difference: '0.00',
    balanced: true,
    blockers: [],
    canClose: true,
  },
  closedAt: null,
  closedByName: null,
  reopenedAt: null,
  reopenReason: null,
  previousOpenPeriod: null,
  updatedAt: '2026-12-08T10:00:00.000Z',
  actions: ['MATCH', 'CLOSE'],
  ...over,
});
