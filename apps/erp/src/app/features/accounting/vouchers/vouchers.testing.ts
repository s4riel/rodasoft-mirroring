import type { EntryDetail, EntryListItem, PendingPostingItem } from '@rodasoft/domain';

export const MANAGER = ['accounting.accounts.view', 'accounting.entries.view', 'accounting.entries.create', 'accounting.entries.post', 'accounting.entries.reverse'];
export const READER = ['accounting.entries.view'];

export const listItem = (over: Partial<EntryListItem> = {}): EntryListItem => ({
  id: 'e1',
  number: 'E-2026-0001',
  type: 'EXPENSE',
  date: '2026-12-01',
  gloss: 'Pago de alquiler',
  origin: 'MANUAL',
  status: 'POSTED',
  total: '1500.00',
  source: null,
  ...over,
});

export const detail = (over: Partial<EntryDetail> = {}): EntryDetail => ({
  ...listItem(),
  period: '2026-12',
  fiscalYear: 2026,
  lines: [
    { lineNo: 1, accountId: 'a1', accountCode: '5.1.1.01', accountName: 'Alquileres', debit: '1500.00', credit: '0.00', currency: 'BOB', foreignAmount: null, exchangeRate: null, partyType: null, partyId: null, partyName: null, costCenterId: null, costCenterName: null, bankAccountId: null, bankAccountName: null, gloss: null },
    { lineNo: 2, accountId: 'a2', accountCode: '1.1.1.01', accountName: 'Caja', debit: '0.00', credit: '1500.00', currency: 'BOB', foreignAmount: null, exchangeRate: null, partyType: null, partyId: null, partyName: null, costCenterId: null, costCenterName: null, bankAccountId: null, bankAccountName: null, gloss: null },
  ],
  totals: { debit: '1500.00', credit: '1500.00', difference: '0.00' },
  attachments: [],
  reversalOf: null,
  reversedBy: null,
  reversalReason: null,
  voidReason: null,
  createdByName: 'Ana Contadora',
  postedByName: 'Ana Contadora',
  postedAt: '2026-12-01T14:00:00.000Z',
  updatedAt: '2026-12-01T14:00:00.000Z',
  ...over,
});

export const pendingItem = (over: Partial<PendingPostingItem> = {}): PendingPostingItem => ({
  id: 'p1',
  event: 'sales.pos.completed',
  source: { type: 'SALE', id: 's1', number: 'V-0001', route: '/sales/orders/s1' },
  sourceDate: '2026-12-01',
  reasonCode: 'MAPPING_MISSING',
  reasonDetail: 'vat.debit',
  status: 'WAITING',
  attempts: 2,
  lastAttemptAt: '2026-12-01T14:00:00.000Z',
  resolvedEntryId: null,
  dismissReason: null,
  ...over,
});
