import { BANK_REOPEN_REASON_MAX, daysApart, referencesMatch, periodEnd, previousPeriod, reconciliationSummary, statementBalanceAt, suggestMatches, validateBankReopenReason, validateMatch } from './bank-reconciliation';
import { bankReconciliationMachine } from './state-machine';

const line = (id: string, date: string, amount: string, reference: string | null = null) => ({ id, date, amount, reference });

describe('months', () => {
  it('knows the last day and the month before', () => {
    expect(periodEnd('2026-02')).toBe('2026-02-28');
    expect(periodEnd('2028-02')).toBe('2028-02-29');
    expect(periodEnd('2026-12')).toBe('2026-12-31');
    expect(previousPeriod('2026-01')).toBe('2025-12');
    expect(previousPeriod('2026-11')).toBe('2026-10');
    expect(daysApart('2026-12-01', '2026-12-04')).toBe(3);
  });
});

describe('references and confidence', () => {
  it('compares references ignoring case, spaces and dashes, and never a short one', () => {
    expect(referencesMatch('DEP-0012', 'dep 0012')).toBe(true);
    expect(referencesMatch('Transferencia 884112', '884112')).toBe(true);
    expect(referencesMatch('Transferencia 8841', '8841')).toBe(false);
    expect(referencesMatch('000123456789', '123')).toBe(false);
    expect(referencesMatch('123', '123')).toBe(true);
    expect(referencesMatch('1', '1')).toBe(false);
    expect(referencesMatch(null, 'DEP-1')).toBe(false);
    expect(referencesMatch('DEP-1', 'DEP-2')).toBe(false);
  });

  it('is HIGH when the references match and MEDIUM when only amount and date do', () => {
    expect(suggestMatches([line('s1', '2026-12-05', '300.00', 'DEP-77')], [line('b1', '2026-12-05', '300.00', 'dep77')], 3)[0]?.confidence).toBe('HIGH');
    expect(suggestMatches([line('s1', '2026-12-05', '300.00', 'DEP-77')], [line('b1', '2026-12-05', '300.00', null)], 3)[0]?.confidence).toBe('MEDIUM');
  });

  it('prefers the book line quoting the same reference over a closer date', () => {
    const result = suggestMatches([line('s1', '2026-12-05', '300.00', 'REF-900')], [line('near', '2026-12-05', '300.00', 'OTHER-1'), line('quoted', '2026-12-03', '300.00', 'ref900')], 3);
    expect(result).toEqual([{ statementLineIds: ['s1'], journalLineIds: ['quoted'], basis: 'EXACT', confidence: 'HIGH' }]);
  });

  it('marks a grouped suggestion HIGH only when every book line quotes the reference', () => {
    const grouped = suggestMatches([line('s1', '2026-12-05', '300.00', 'LOTE-5')], [line('b1', '2026-12-05', '100.00', 'lote 5'), line('b2', '2026-12-05', '200.00', 'lote5')], 3);
    expect(grouped[0]).toMatchObject({ basis: 'GROUPED', confidence: 'HIGH' });
    const mixed = suggestMatches([line('s1', '2026-12-05', '300.00', 'LOTE-5')], [line('b1', '2026-12-05', '100.00', 'lote 5'), line('b2', '2026-12-05', '200.00')], 3);
    expect(mixed[0]).toMatchObject({ basis: 'GROUPED', confidence: 'MEDIUM' });
  });
});

describe('suggestMatches', () => {
  it('pairs a statement line with the book line of the same amount inside the window', () => {
    const result = suggestMatches([line('s1', '2026-12-05', '300.00')], [line('b1', '2026-12-04', '300.00')], 3);
    expect(result).toEqual([{ statementLineIds: ['s1'], journalLineIds: ['b1'], basis: 'EXACT', confidence: 'MEDIUM' }]);
  });

  it('does not pair lines further apart than the window or with another amount', () => {
    expect(suggestMatches([line('s1', '2026-12-10', '300.00')], [line('b1', '2026-12-04', '300.00')], 3)).toEqual([]);
    expect(suggestMatches([line('s1', '2026-12-05', '300.00')], [line('b1', '2026-12-05', '300.01')], 3)).toEqual([]);
  });

  it('keeps the sign: a deposit is never paired with a payment of the same size', () => {
    expect(suggestMatches([line('s1', '2026-12-05', '300.00')], [line('b1', '2026-12-05', '-300.00')], 3)).toEqual([]);
  });

  it('takes the closest date and uses every book line once', () => {
    const result = suggestMatches(
      [line('s1', '2026-12-05', '100.00'), line('s2', '2026-12-05', '100.00')],
      [line('b1', '2026-12-03', '100.00'), line('b2', '2026-12-05', '100.00')],
      3,
    );
    expect(result).toEqual([
      { statementLineIds: ['s1'], journalLineIds: ['b2'], basis: 'EXACT', confidence: 'MEDIUM' },
      { statementLineIds: ['s2'], journalLineIds: ['b1'], basis: 'EXACT', confidence: 'MEDIUM' },
    ]);
  });

  it('groups two or more book lines that add up to one statement line', () => {
    const result = suggestMatches([line('s1', '2026-12-05', '300.00')], [line('b1', '2026-12-04', '100.00'), line('b2', '2026-12-05', '200.00'), line('b3', '2026-12-05', '50.00')], 3);
    expect(result).toEqual([{ statementLineIds: ['s1'], journalLineIds: ['b1', 'b2'], basis: 'GROUPED', confidence: 'MEDIUM' }]);
  });

  it('does not group lines of the other sign', () => {
    expect(suggestMatches([line('s1', '2026-12-05', '300.00')], [line('b1', '2026-12-05', '500.00'), line('b2', '2026-12-05', '-200.00')], 3)).toEqual([]);
  });

  it('is deterministic whatever the order of the input', () => {
    const statement = [line('s2', '2026-12-06', '40.00'), line('s1', '2026-12-05', '40.00')];
    const book = [line('b2', '2026-12-06', '40.00'), line('b1', '2026-12-05', '40.00')];
    expect(suggestMatches(statement, book, 3)).toEqual(suggestMatches([...statement].reverse(), [...book].reverse(), 3));
  });
});

describe('validateMatch', () => {
  it('needs both sides and the same total', () => {
    expect(validateMatch([], ['1.00'])).toBe('EMPTY');
    expect(validateMatch(['1.00'], [])).toBe('EMPTY');
    expect(validateMatch(['300.00'], ['100.00', '200.00'])).toBeNull();
    expect(validateMatch(['300.00'], ['100.00', '199.99'])).toBe('AMOUNT_MISMATCH');
  });
});

describe('reconciliationSummary', () => {
  const base = { statementBalance: '1500.00', bookBalance: '1500.00', unmatchedBook: [], unmatchedStatement: [], started: true, previousOpen: false };

  it('balances when both sides agree with nothing pending', () => {
    const summary = reconciliationSummary(base);
    expect(summary).toMatchObject({ balanced: true, difference: '0.00', canClose: true, blockers: [] });
  });

  it('adds what the bank has not seen to the statement and what the books lack to the books', () => {
    // the bank shows 1,195; a cheque of 300 is outstanding (book -300) and a charge of 5 is not booked yet (statement -5)
    const summary = reconciliationSummary({ statementBalance: '1805.00', bookBalance: '1500.00', unmatchedBook: ['-300.00'], unmatchedStatement: ['-5.00'], started: true, previousOpen: false });
    expect(summary.adjustedStatement).toBe('1505.00');
    expect(summary.adjustedBook).toBe('1495.00');
    expect(summary).toMatchObject({ difference: '10.00', balanced: false, blockers: ['DIFFERENCE'], canClose: false });
  });

  it('closes when the pending items explain the difference', () => {
    const summary = reconciliationSummary({ statementBalance: '1805.00', bookBalance: '1500.00', unmatchedBook: ['-300.00'], unmatchedStatement: ['5.00'], started: true, previousOpen: false });
    expect(summary).toMatchObject({ adjustedStatement: '1505.00', adjustedBook: '1505.00', balanced: true, canClose: true });
  });

  it('cannot be judged without a statement, a start or with the previous month open', () => {
    expect(reconciliationSummary({ ...base, statementBalance: null })).toMatchObject({ difference: null, balanced: false, blockers: ['STATEMENT_MISSING'] });
    expect(reconciliationSummary({ ...base, started: false }).blockers).toEqual(['NOT_STARTED']);
    expect(reconciliationSummary({ ...base, previousOpen: true }).blockers).toEqual(['PREVIOUS_OPEN']);
  });
});

describe('statementBalanceAt', () => {
  it('rebuilds the balance from the first opening and the lines up to the end of the month', () => {
    expect(statementBalanceAt('1200.00', '2026-12', '2026-12', ['300.00', '-5.00'])).toBe('1495.00');
  });
  it('is unknown when no statement reaches the month', () => {
    expect(statementBalanceAt('1200.00', '2026-11', '2026-12', [])).toBeNull();
    expect(statementBalanceAt(null, null, '2026-12', [])).toBeNull();
  });
});

describe('validateBankReopenReason', () => {
  it('asks for 10 to 500 characters', () => {
    expect(validateBankReopenReason(undefined)).toBe('REASON_REQUIRED');
    expect(validateBankReopenReason('corto')).toBe('REASON_TOO_SHORT');
    expect(validateBankReopenReason('x'.repeat(BANK_REOPEN_REASON_MAX + 1))).toBe('REASON_TOO_LONG');
    expect(validateBankReopenReason('Falta un depósito')).toBeNull();
  });
});

describe('bankReconciliationMachine', () => {
  it('closes an open reconciliation and reopens a closed one, and nothing else', () => {
    expect(bankReconciliationMachine.can('OPEN', 'close')).toBe(true);
    expect(bankReconciliationMachine.can('CLOSED', 'reopen')).toBe(true);
    expect(bankReconciliationMachine.can('OPEN', 'reopen')).toBe(false);
    expect(bankReconciliationMachine.can('CLOSED', 'close')).toBe(false);
  });
});
