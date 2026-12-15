import {
  addDraftSums,
  yearCloseActions,
  yearCloseChecklist,
  yearClosingEntries,
  yearOpeningInventory,
  type YearCloseAccount,
  type YearCloseFacts,
} from './accounting-year-close';

const base: YearCloseFacts = {
  status: 'OPEN',
  openMonths: [],
  previousOpenYears: [],
  iueProvision: 'DONE',
  inflationEnabled: false,
  inflationPosted: false,
  nextFirstMonthClosed: false,
  draftCount: 0,
};

const account = (id: string, code: string, type: YearCloseAccount['type'], nature: YearCloseAccount['nature'], isPostable = true): YearCloseAccount => ({ id, code, name: `Cuenta ${code}`, type, nature, isPostable });

const ACCOUNTS: YearCloseAccount[] = [
  account('cash', '1.1.1.01', 'ASSET', 'DEBIT'),
  account('sales', '4.1.1.01', 'INCOME', 'CREDIT'),
  account('returns', '4.2.1.02', 'INCOME', 'DEBIT'),
  account('cogs', '5.1.1.01', 'EXPENSE', 'DEBIT'),
  account('rent', '5.2.2.01', 'EXPENSE', 'DEBIT'),
  account('capital', '3.1.1.01', 'EQUITY', 'CREDIT'),
  account('accumulated', '3.2.1.01', 'EQUITY', 'CREDIT'),
  account('year', '3.2.2.01', 'EQUITY', 'CREDIT'),
  account('group', '5.2', 'EXPENSE', 'DEBIT', false),
];
const roles = { year: ACCOUNTS[7] as YearCloseAccount, accumulated: ACCOUNTS[6] as YearCloseAccount };
const sums = (entries: Record<string, [string, string]>) => new Map(Object.entries(entries).map(([id, [debit, credit]]) => [id, { debit, credit }]));

describe('yearCloseChecklist', () => {
  it('lets a year with everything done close', () => {
    const checklist = yearCloseChecklist(base);
    expect(checklist.canClose).toBe(true);
    expect(checklist.blockers).toEqual([]);
    expect(checklist.items.find((item) => item.key === 'INFLATION_ADJUSTMENT')?.state).toBe('NOT_APPLICABLE');
  });

  it('blocks while a month is open and says which ones', () => {
    const checklist = yearCloseChecklist({ ...base, openMonths: ['2026-11', '2026-12'] });
    expect(checklist.canClose).toBe(false);
    expect(checklist.blockers).toEqual(['MONTHS_CLOSED']);
    expect(checklist.items[0]?.detail).toContain('2026-11, 2026-12');
  });

  it('blocks while an earlier year of the books is open', () => {
    expect(yearCloseChecklist({ ...base, previousOpenYears: [2025] }).blockers).toEqual(['PREVIOUS_YEAR_CLOSED']);
  });

  it('asks for the IUE provision only when there is IUE', () => {
    expect(yearCloseChecklist({ ...base, iueProvision: 'PENDING' }).blockers).toEqual(['IUE_PROVISION']);
    const loss = yearCloseChecklist({ ...base, iueProvision: 'NOT_APPLICABLE' });
    expect(loss.canClose).toBe(true);
    expect(loss.items.find((item) => item.key === 'IUE_PROVISION')?.state).toBe('NOT_APPLICABLE');
  });

  it('treats the UFV adjustment as a control: off, confirmed by the entry, or a warning that needs confirmation', () => {
    expect(yearCloseChecklist({ ...base, inflationEnabled: true, inflationPosted: true }).needsInflationConfirmation).toBe(false);
    const missing = yearCloseChecklist({ ...base, inflationEnabled: true });
    expect(missing.warnings).toEqual(['INFLATION_ADJUSTMENT']);
    expect(missing.needsInflationConfirmation).toBe(true);
    expect(missing.canClose).toBe(true);
    expect(yearCloseChecklist({ ...base, inflationEnabled: false }).needsInflationConfirmation).toBe(false);
  });

  it('blocks when the first month of the next year is closed and warns about drafts', () => {
    expect(yearCloseChecklist({ ...base, nextFirstMonthClosed: true }).blockers).toEqual(['NEXT_YEAR_FIRST_MONTH_OPEN']);
    const drafts = yearCloseChecklist({ ...base, draftCount: 2 });
    expect(drafts.warnings).toEqual(['DRAFTS']);
    expect(drafts.canClose).toBe(true);
  });

  it('never closes a closed year', () => {
    expect(yearCloseChecklist({ ...base, status: 'CLOSED' }).canClose).toBe(false);
  });
});

describe('yearClosingEntries', () => {
  it('closes a profit into the result account and moves it to the accumulated results', () => {
    const build = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '1000.00'], returns: ['100.50', '0.00'], cogs: ['400.25', '0.00'], rent: ['99.99', '0.00'] }), undefined, roles, 2026);
    expect(build.kind).toBe('PROFIT');
    expect(build.net).toBe('399.26');
    const results = build.results;
    expect(results?.debit).toBe(results?.credit);
    expect(results?.lines.find((line) => line.accountId === 'sales')).toMatchObject({ debit: '1000.00', credit: '0.00' });
    expect(results?.lines.find((line) => line.accountId === 'cogs')).toMatchObject({ debit: '0.00', credit: '400.25' });
    // a contra-income account (debit balance) closes with a credit
    expect(results?.lines.find((line) => line.accountId === 'returns')).toMatchObject({ debit: '0.00', credit: '100.50' });
    expect(results?.lines.at(-1)).toMatchObject({ accountId: 'year', debit: '0.00', credit: '399.26' });
    expect(build.transfer?.lines).toEqual([
      expect.objectContaining({ accountId: 'year', debit: '399.26', credit: '0.00' }),
      expect.objectContaining({ accountId: 'accumulated', debit: '0.00', credit: '399.26' }),
    ]);
  });

  it('closes a loss with a debit to the result account and a transfer that debits the accumulated results', () => {
    const build = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '100.00'], rent: ['250.10', '0.00'] }), undefined, roles, 2026);
    expect(build.kind).toBe('LOSS');
    expect(build.net).toBe('150.10');
    expect(build.results?.lines.at(-1)).toMatchObject({ accountId: 'year', debit: '150.10', credit: '0.00' });
    expect(build.transfer?.lines).toEqual([
      expect.objectContaining({ accountId: 'year', debit: '0.00', credit: '150.10' }),
      expect.objectContaining({ accountId: 'accumulated', debit: '150.10', credit: '0.00' }),
    ]);
  });

  it('posts no balancing line and no transfer when income equals expense', () => {
    const build = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '300.00'], rent: ['300.00', '0.00'] }), undefined, roles, 2026);
    expect(build.kind).toBe('ZERO');
    expect(build.results?.lines).toHaveLength(2);
    expect(build.results?.debit).toBe(build.results?.credit);
    expect(build.transfer).toBeNull();
  });

  it('skips the first entry when the year has no income or expense movements', () => {
    const build = yearClosingEntries(ACCOUNTS, sums({ cash: ['50.00', '0.00'] }), undefined, roles, 2026);
    expect(build.results).toBeNull();
    expect(build.transfer).toBeNull();
    expect(build.net).toBe('0.00');
  });

  it('ignores parent accounts and accounts that net to zero', () => {
    const build = yearClosingEntries(ACCOUNTS, sums({ group: ['10.00', '0.00'], rent: ['20.00', '20.00'], sales: ['0.00', '5.00'] }), undefined, roles, 2026);
    expect(build.results?.lines.map((line) => line.accountId)).toEqual(['sales', 'year']);
  });

  it('carries what the result account already holds into the transfer', () => {
    // a manual voucher left 60.00 credit on "Resultados de la gestión": it moves with the result of the year
    const build = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '40.00'] }), { debit: '0.00', credit: '60.00' }, roles, 2026);
    expect(build.transfer?.lines[0]).toMatchObject({ accountId: 'year', debit: '100.00' });
  });

  it('is the same whatever the order of the accounts', () => {
    const forward = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '10.00'], rent: ['4.00', '0.00'] }), undefined, roles, 2026);
    const backward = yearClosingEntries([...ACCOUNTS].reverse(), sums({ sales: ['0.00', '10.00'], rent: ['4.00', '0.00'] }), undefined, roles, 2026);
    expect(backward).toEqual(forward);
  });
});

describe('yearOpeningInventory', () => {
  it('lists the balance sheet accounts after the closing entries and balances', () => {
    const closing = yearClosingEntries(ACCOUNTS, sums({ sales: ['0.00', '1000.00'], rent: ['400.00', '0.00'] }), undefined, roles, 2026);
    const books = addDraftSums(sums({ cash: ['1600.00', '0.00'], capital: ['0.00', '1000.00'], sales: ['0.00', '1000.00'], rent: ['400.00', '0.00'], accumulated: ['0.00', '0.00'] }), [closing.results, closing.transfer]);
    // the books before closing do not balance on their own here (cash 1600 vs capital 1000 and the result 600): the closing entries complete it
    const inventory = yearOpeningInventory(ACCOUNTS, books);
    expect(inventory.balanced).toBe(true);
    expect(inventory.debit).toBe('1600.00');
    expect(inventory.lines.map((line) => line.accountId)).toEqual(['cash', 'capital', 'accumulated']);
    expect(inventory.lines.find((line) => line.accountId === 'accumulated')?.credit).toBe('600.00');
    expect(inventory.lines.some((line) => ['sales', 'rent', 'year'].includes(line.accountId))).toBe(false);
  });

  it('is empty when there are no balances', () => {
    expect(yearOpeningInventory(ACCOUNTS, new Map())).toEqual({ lines: [], debit: '0.00', credit: '0.00', balanced: true });
  });
});

describe('yearCloseActions', () => {
  it('needs the permission and follows the machine', () => {
    expect(yearCloseActions('OPEN', ['accounting.closings.manage'])).toEqual(['CLOSE']);
    expect(yearCloseActions('CLOSED', ['accounting.closings.manage'])).toEqual(['REOPEN']);
    expect(yearCloseActions('OPEN', ['accounting.entries.view'])).toEqual([]);
  });
});
