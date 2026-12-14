import { accountingPeriodActions, canReopenPeriod, monthCloseChecklist, type MonthCloseFacts, validateCloseReason } from './accounting-close';

const facts = (overrides: Partial<MonthCloseFacts> = {}): MonthCloseFacts => ({
  period: '2026-10',
  status: 'OPEN',
  endDate: '2026-10-31',
  previous: { status: 'CLOSED', endDate: '2026-09-30' },
  startDate: '2026-01-01',
  waitingCount: 0,
  draftCount: 0,
  vatStatus: 'CLOSED',
  vatDocumentCount: 4,
  ...overrides,
});
const strict = { closeRequiresVatPeriod: true };
const lax = { closeRequiresVatPeriod: false };
const stateOf = (result: ReturnType<typeof monthCloseChecklist>, key: string) => result.items.find((item) => item.key === key)?.state;

describe('monthCloseChecklist', () => {
  it('lists the six items of the story plus the pending modules, in order', () => {
    const result = monthCloseChecklist(facts(), lax, '2026-11-02');
    expect(result.items.map((item) => item.key)).toEqual(['MONTH_ENDED', 'PREVIOUS_CLOSED', 'NO_WAITING_EVENTS', 'NO_DRAFTS', 'VAT_PERIOD_CLOSED', 'BANKS_RECONCILED', 'DEPRECIATION_POSTED', 'PAYROLL_POSTED']);
    expect(result.canClose).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(['BANKS_RECONCILED', 'DEPRECIATION_POSTED', 'PAYROLL_POSTED'].map((key) => stateOf(result, key))).toEqual(['NOT_APPLICABLE', 'NOT_APPLICABLE', 'NOT_APPLICABLE']);
  });

  it('banks: not applicable until an account starts reconciling, OK when every one has the month, a warning (or a blocker by setting) when some does not', () => {
    const at = (banks: MonthCloseFacts['banks'], settings: Parameters<typeof monthCloseChecklist>[1] = lax) => monthCloseChecklist(facts({ banks }), settings, '2026-11-02');
    expect(stateOf(at({ started: 0, reconciled: 0 }), 'BANKS_RECONCILED')).toBe('NOT_APPLICABLE');
    expect(stateOf(at({ started: 2, reconciled: 2 }), 'BANKS_RECONCILED')).toBe('OK');
    const warned = at({ started: 2, reconciled: 1 });
    expect(warned.items.find((item) => item.key === 'BANKS_RECONCILED')).toMatchObject({ state: 'WARNING', count: 1, detail: '1 cuenta sin conciliar', linkTarget: 'BANKS' });
    expect(warned.canClose).toBe(true);
    const blocked = at({ started: 3, reconciled: 0 }, { closeRequiresVatPeriod: false, closeRequiresBankReconciliation: true });
    expect(blocked.items.find((item) => item.key === 'BANKS_RECONCILED')).toMatchObject({ state: 'BLOCKER', count: 3, detail: '3 cuentas sin conciliar' });
    expect(blocked.canClose).toBe(false);
  });

  it('the month closes only after its last day', () => {
    expect(stateOf(monthCloseChecklist(facts(), lax, '2026-10-31'), 'MONTH_ENDED')).toBe('BLOCKER');
    expect(stateOf(monthCloseChecklist(facts(), lax, '2026-11-01'), 'MONTH_ENDED')).toBe('OK');
  });

  it('the previous month must be closed, unless it does not exist or ends before the start date', () => {
    const open = monthCloseChecklist(facts({ previous: { status: 'OPEN', endDate: '2026-09-30' } }), lax, '2026-11-02');
    expect(stateOf(open, 'PREVIOUS_CLOSED')).toBe('BLOCKER');
    expect(open.canClose).toBe(false);
    expect(stateOf(monthCloseChecklist(facts({ previous: null }), lax, '2026-11-02'), 'PREVIOUS_CLOSED')).toBe('OK');
    expect(stateOf(monthCloseChecklist(facts({ previous: { status: 'OPEN', endDate: '2026-09-30' }, startDate: '2026-10-01' }), lax, '2026-11-02'), 'PREVIOUS_CLOSED')).toBe('OK');
    expect(stateOf(monthCloseChecklist(facts({ previous: { status: 'OPEN', endDate: '2026-09-30' }, startDate: '2026-09-30' }), lax, '2026-11-02'), 'PREVIOUS_CLOSED')).toBe('BLOCKER');
  });

  it('waiting events block with their count', () => {
    const result = monthCloseChecklist(facts({ waitingCount: 3 }), lax, '2026-11-02');
    const item = result.items.find((row) => row.key === 'NO_WAITING_EVENTS');
    expect(item).toMatchObject({ state: 'BLOCKER', count: 3, detail: '3 eventos en espera', linkTarget: 'PENDING_POSTINGS' });
    expect(monthCloseChecklist(facts({ waitingCount: 1 }), lax, '2026-11-02').items[2].detail).toBe('1 evento en espera');
    expect(result.canClose).toBe(false);
  });

  it('drafts only warn: the month still closes', () => {
    const result = monthCloseChecklist(facts({ draftCount: 2 }), lax, '2026-11-02');
    expect(result.items.find((row) => row.key === 'NO_DRAFTS')).toMatchObject({ state: 'WARNING', count: 2, detail: '2 borradores', linkTarget: 'JOURNAL_DRAFTS' });
    expect(result.warnings).toEqual(['NO_DRAFTS']);
    expect(result.canClose).toBe(true);
  });

  it('the VAT period warns, or blocks when the company requires it; a month without documents needs none', () => {
    const open = facts({ vatStatus: 'OPEN' });
    expect(stateOf(monthCloseChecklist(open, lax, '2026-11-02'), 'VAT_PERIOD_CLOSED')).toBe('WARNING');
    expect(monthCloseChecklist(open, lax, '2026-11-02').canClose).toBe(true);
    expect(stateOf(monthCloseChecklist(open, strict, '2026-11-02'), 'VAT_PERIOD_CLOSED')).toBe('BLOCKER');
    expect(monthCloseChecklist(open, strict, '2026-11-02').canClose).toBe(false);
    expect(stateOf(monthCloseChecklist(facts({ vatStatus: null }), strict, '2026-11-02'), 'VAT_PERIOD_CLOSED')).toBe('BLOCKER');
    expect(stateOf(monthCloseChecklist(facts({ vatStatus: null, vatDocumentCount: 0 }), strict, '2026-11-02'), 'VAT_PERIOD_CLOSED')).toBe('OK');
    expect(stateOf(monthCloseChecklist(facts({ vatStatus: 'FILED' }), strict, '2026-11-02'), 'VAT_PERIOD_CLOSED')).toBe('OK');
  });

  it('a closed month cannot close again', () => {
    expect(monthCloseChecklist(facts({ status: 'CLOSED' }), lax, '2026-11-02').canClose).toBe(false);
  });
});

describe('canReopenPeriod', () => {
  it('reopens a closed month when the next one is open and the year too', () => {
    expect(canReopenPeriod('CLOSED', 'OPEN', 'OPEN')).toBeNull();
    expect(canReopenPeriod('CLOSED', null, 'OPEN')).toBeNull();
  });
  it('refuses an open month, a closed next month and a closed fiscal year', () => {
    expect(canReopenPeriod('OPEN', null, 'OPEN')).toBe('NOT_CLOSED');
    expect(canReopenPeriod('CLOSED', 'CLOSED', 'OPEN')).toBe('NEXT_PERIOD_CLOSED');
    expect(canReopenPeriod('CLOSED', 'OPEN', 'CLOSED')).toBe('FISCAL_YEAR_CLOSED');
  });
});

describe('validateCloseReason', () => {
  it('follows the 10 to 500 characters rule, trimmed', () => {
    expect(validateCloseReason(undefined)).toEqual(['REASON_REQUIRED']);
    expect(validateCloseReason('   ')).toEqual(['REASON_REQUIRED']);
    expect(validateCloseReason('corto')).toEqual(['REASON_TOO_SHORT']);
    expect(validateCloseReason('x'.repeat(501))).toEqual(['REASON_TOO_LONG']);
    expect(validateCloseReason('Falta una factura')).toEqual([]);
  });
});

describe('accountingPeriodActions', () => {
  it('offers close or reopen only with the permission', () => {
    expect(accountingPeriodActions('OPEN', ['accounting.closings.manage'])).toEqual(['CLOSE']);
    expect(accountingPeriodActions('CLOSED', ['accounting.closings.manage'])).toEqual(['REOPEN']);
    expect(accountingPeriodActions('OPEN', ['accounting.entries.view'])).toEqual([]);
  });
});
