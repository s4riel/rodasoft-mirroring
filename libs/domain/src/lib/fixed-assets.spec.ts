import { monthCloseChecklist, type MonthCloseFacts } from './accounting-close';
import { entryTotals } from './accounting-entries';
import {
  DS24051_CATEGORIES,
  acquisitionEntry,
  addMonths,
  assetCard,
  depreciationPreview,
  depreciationRunEntry,
  depreciationStartPeriod,
  disposalEntry,
  disposalResult,
  firstUnpostedPeriod,
  formatFixedAssetNumber,
  lastDayOfPeriod,
  monthlyDepreciation,
  periodReachedLastDay,
  validateDisposal,
  validateFixedAsset,
  type DepreciableAsset,
} from './fixed-assets';
import { BOLIVIAN_CHART_OF_ACCOUNTS } from './accounting-seed';
import { depreciationRunMachine, fixedAssetMachine } from './state-machine';

const computer = (over: Partial<DepreciableAsset> = {}): DepreciableAsset => ({
  id: 'a1',
  acquisitionValue: '4800.00',
  residualValue: '0.00',
  ratePercent: '25.00',
  depreciable: true,
  startPeriod: '2026-02',
  accumulatedAtStart: '0.00',
  posted: [],
  status: 'ACTIVE',
  ...over,
});

const accounts: Record<string, string> = { 'assets.disposal-gain': 'gain', 'assets.disposal-loss': 'loss', 'expenses.default': 'expenses', grni: 'grni', 'depreciation.expense': 'dep-expense' };
const resolve = (role: string): string | null => accounts[role] ?? null;

describe('fixed asset numbering and months', () => {
  it('prints the AF- series with four digits', () => {
    expect(formatFixedAssetNumber(1)).toBe('AF-0001');
    expect(formatFixedAssetNumber(123)).toBe('AF-0123');
  });

  it('depreciation starts the month after the acquisition, even on the last day of a month', () => {
    expect(depreciationStartPeriod('2026-01-15')).toBe('2026-02');
    expect(depreciationStartPeriod('2026-01-31')).toBe('2026-02');
    expect(depreciationStartPeriod('2026-12-31')).toBe('2027-01');
  });

  it('shifts and closes months', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(lastDayOfPeriod('2028-02')).toBe('2028-02-29');
    expect(lastDayOfPeriod('2026-11')).toBe('2026-11-30');
  });
});

describe('DS 24051 categories', () => {
  it('seeds the annex rates and points to accounts that exist in the standard chart', () => {
    const rates = Object.fromEntries(DS24051_CATEGORIES.map((category) => [category.name, category.ratePercent]));
    expect(rates).toMatchObject({ Edificaciones: '2.50', 'Muebles y enseres': '10.00', Maquinaria: '12.50', Vehículos: '20.00', 'Equipos de computación': '25.00', Herramientas: '25.00', Terrenos: '0.00' });
    const codes = new Set(BOLIVIAN_CHART_OF_ACCOUNTS.filter((account) => account.postable).map((account) => account.code));
    for (const category of DS24051_CATEGORIES) {
      expect(codes.has(category.assetAccountCode)).toBe(true);
      if (category.accumulatedAccountCode) expect(codes.has(category.accumulatedAccountCode)).toBe(true);
    }
    expect(DS24051_CATEGORIES.find((category) => category.code === 'LAND')?.depreciable).toBe(false);
  });
});

describe('monthlyDepreciation', () => {
  it('is straight line: value × rate / 12', () => {
    expect(monthlyDepreciation(computer(), '2026-02').toString()).toBe('100.00');
  });

  it('does nothing before the start month and starts on it', () => {
    expect(monthlyDepreciation(computer(), '2026-01').toString()).toBe('0.00');
    expect(monthlyDepreciation(computer(), '2026-02').toString()).toBe('100.00');
  });

  it('leaves the residual value out of the base', () => {
    expect(monthlyDepreciation(computer({ residualValue: '1200.00' }), '2026-02').toString()).toBe('75.00');
  });

  it('is zero for land', () => {
    expect(monthlyDepreciation(computer({ depreciable: false, ratePercent: '0.00' }), '2026-02').toString()).toBe('0.00');
  });

  it('starts from the opening accumulated depreciation of an existing asset', () => {
    const asset = computer({ accumulatedAtStart: '4750.00', startPeriod: '2026-05' });
    // only 50.00 is left to depreciate: less than a month, so it takes it all
    expect(monthlyDepreciation(asset, '2026-05').toString()).toBe('50.00');
    expect(monthlyDepreciation({ ...asset, posted: [{ period: '2026-05', amount: '50.00' }] }, '2026-06').toString()).toBe('0.00');
  });

  it('is capped at what is left and the last month takes the rounding rest', () => {
    // 1000.00 at 25 % = 20.8333 → 20.83 a month; 47 months leave 20.99, the 48th takes it all
    const asset = computer({ acquisitionValue: '1000.00' });
    let accumulated = '0.00';
    const posted: { period: string; amount: string }[] = [];
    let last = '';
    for (let i = 0; i < 60; i++) {
      const period = addMonths('2026-02', i);
      const amount = monthlyDepreciation({ ...asset, posted }, period);
      if (amount.isZero()) break;
      posted.push({ period, amount: amount.toString() });
      last = amount.toString();
      accumulated = posted.reduce((sum, line) => (Number(sum) + Number(line.amount)).toFixed(2), '0.00');
    }
    expect(posted).toHaveLength(48);
    expect(accumulated).toBe('1000.00');
    expect(last).toBe('20.99');
  });

  it('is zero from the month the asset left the books', () => {
    const asset = computer({ disposedAt: '2026-06-10', status: 'DISPOSED' });
    expect(monthlyDepreciation(asset, '2026-05').toString()).toBe('100.00');
    expect(monthlyDepreciation(asset, '2026-06').toString()).toBe('0.00');
  });
});

describe('depreciationPreview and the asset card', () => {
  it('previews every asset with something to depreciate and totals them', () => {
    const preview = depreciationPreview([computer(), computer({ id: 'a2', acquisitionValue: '1200.00', startPeriod: '2026-03' }), computer({ id: 'land', depreciable: false })], '2026-02');
    expect(preview.lines.map((line) => line.assetId)).toEqual(['a1']);
    expect(preview.total).toBe('100.00');
    expect(preview.lines[0]).toMatchObject({ accumulatedAfter: '100.00', bookValueAfter: '4700.00' });
  });

  it('shows accumulated depreciation, book value and the schedule to the end of the life', () => {
    const card = assetCard(computer({ posted: [{ period: '2026-02', amount: '100.00' }, { period: '2026-03', amount: '100.00' }] }));
    expect(card.accumulated).toBe('200.00');
    expect(card.bookValue).toBe('4600.00');
    expect(card.remaining).toBe('4600.00');
    expect(card.schedule).toHaveLength(46);
    expect(card.schedule[0]).toMatchObject({ period: '2026-04', amount: '100.00' });
    expect(card.schedule.at(-1)).toMatchObject({ bookValueAfter: '0.00' });
  });

  it('has no schedule once the asset left the books or is land', () => {
    expect(assetCard(computer({ status: 'SOLD' })).schedule).toEqual([]);
    expect(assetCard(computer({ depreciable: false })).schedule).toEqual([]);
  });

  it('finds the first month without its posted line', () => {
    const asset = computer({ posted: [{ period: '2026-02', amount: '100.00' }] });
    expect(firstUnpostedPeriod(asset, '2026-04')).toBe('2026-03');
    expect(firstUnpostedPeriod(asset, '2026-02')).toBeNull();
    expect(firstUnpostedPeriod(computer(), '2026-01')).toBeNull();
  });
});

describe('periodReachedLastDay', () => {
  it('opens on the last day of the month, not before', () => {
    expect(periodReachedLastDay('2026-12', '2026-12-30')).toBe(false);
    expect(periodReachedLastDay('2026-12', '2026-12-31')).toBe(true);
    expect(periodReachedLastDay('2026-02', '2026-02-28')).toBe(true);
    expect(periodReachedLastDay('2026-02', '2026-03-05')).toBe(true);
  });
});

describe('validation', () => {
  const base = { name: 'Laptop', acquisitionSource: 'PURCHASE_INVOICE' as const, purchaseInvoiceId: 'invoice-1', acquisitionValue: '4800.00', responsibleName: 'Ana', depreciable: true };

  it('accepts a complete asset', () => {
    expect(validateFixedAsset(base)).toEqual([]);
  });

  it('refuses a missing name, a zero value, a residual value not below the cost and no responsible person', () => {
    expect(validateFixedAsset({ ...base, name: ' ' })).toContain('NAME_REQUIRED');
    expect(validateFixedAsset({ ...base, acquisitionValue: '0.00' })).toContain('VALUE_INVALID');
    expect(validateFixedAsset({ ...base, residualValue: '4800.00' })).toContain('RESIDUAL_INVALID');
    expect(validateFixedAsset({ ...base, responsibleName: '' })).toContain('RESPONSIBLE_REQUIRED');
  });

  it('a purchase-invoice asset needs its invoice', () => {
    expect(validateFixedAsset({ ...base, purchaseInvoiceId: null })).toContain('PURCHASE_INVOICE_REQUIRED');
  });

  it('asks for the counter account of "other" and the date and amount of an existing asset', () => {
    expect(validateFixedAsset({ ...base, acquisitionSource: 'OTHER' })).toContain('COUNTER_ACCOUNT_REQUIRED');
    expect(validateFixedAsset({ ...base, acquisitionSource: 'EXISTING', accumulatedAtStart: '100.00' })).toContain('ACCUMULATED_DATE_REQUIRED');
    expect(validateFixedAsset({ ...base, acquisitionSource: 'EXISTING', accumulatedAtStart: '9999.00', accumulatedAsOf: '2026-01-31' })).toContain('ACCUMULATED_INVALID');
    expect(validateFixedAsset({ ...base, acquisitionSource: 'EXISTING', accumulatedAtStart: '100.00', accumulatedAsOf: '2026-01-31' })).toEqual([]);
  });

  it('a sale needs a price and a counter account, a disposal only a reason', () => {
    const disposal = { date: '2026-06-01', reason: 'Equipo obsoleto', acquisitionDate: '2026-01-01' };
    expect(validateDisposal({ ...disposal, kind: 'DISPOSAL' })).toEqual([]);
    expect(validateDisposal({ ...disposal, kind: 'SALE' })).toEqual(['PRICE_INVALID', 'COUNTER_ACCOUNT_REQUIRED']);
    expect(validateDisposal({ ...disposal, kind: 'SALE', price: '500.00', counterAccountId: 'cash' })).toEqual([]);
    expect(validateDisposal({ ...disposal, kind: 'DISPOSAL', accumulatedAsOf: '2026-07-01' })).toEqual(['DATE_BEFORE_ACQUISITION']);
    expect(validateDisposal({ ...disposal, kind: 'DISPOSAL', reason: 'corta' })).toEqual(['REASON_INVALID']);
    expect(validateDisposal({ ...disposal, kind: 'DISPOSAL', date: '2025-12-31' })).toEqual(['DATE_BEFORE_ACQUISITION']);
  });
});

describe('entries', () => {
  it('reclassifies a purchase invoice cost into the asset account', () => {
    const built = acquisitionEntry({ number: 'AF-0001', name: 'Laptop', value: '4800.00', assetAccountId: 'asset', costCenterId: 'cc', invoiceRole: 'expenses.default', counterAccountId: null }, resolve);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry.lines).toEqual([
      { accountId: 'asset', debit: '4800.00', credit: '0.00', costCenterId: 'cc' },
      { accountId: 'expenses', debit: '0.00', credit: '4800.00' },
    ]);
  });

  it('credits the counter account the user picked for an "other" acquisition, and waits when the invoice role has no account', () => {
    const other = acquisitionEntry({ number: 'AF-0002', name: 'Donación', value: '100.00', assetAccountId: 'asset', costCenterId: null, invoiceRole: null, counterAccountId: 'donations' }, resolve);
    expect(other.ok && other.entry.lines[1]?.accountId).toBe('donations');
    const missing = acquisitionEntry({ number: 'AF-0003', name: 'X', value: '100.00', assetAccountId: 'asset', costCenterId: null, invoiceRole: 'imports.in-transit', counterAccountId: null }, resolve);
    expect(missing).toEqual({ ok: false, missingRoles: ['imports.in-transit'] });
  });

  it('groups the run by category and cost center and balances', () => {
    const built = depreciationRunEntry(
      {
        period: '2026-03',
        groups: [
          { expenseAccountId: null, accumulatedAccountId: 'acc-pc', costCenterId: 'cc1', amount: '100.00' },
          { expenseAccountId: 'exp-veh', accumulatedAccountId: 'acc-veh', costCenterId: 'cc1', amount: '250.50' },
        ],
      },
      resolve,
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry.lines).toHaveLength(4);
    expect(built.entry.lines[0]).toMatchObject({ accountId: 'dep-expense', debit: '100.00', costCenterId: 'cc1' });
    expect(built.entry.lines[3]).toMatchObject({ accountId: 'acc-veh', credit: '250.50' });
    const totals = entryTotals(built.entry.lines);
    expect(totals.debit).toBe('350.50');
    expect(totals.credit).toBe('350.50');
  });

  it('an empty run has nothing to post', () => {
    expect(depreciationRunEntry({ period: '2026-03', groups: [] }, resolve)).toEqual({ ok: false, missingRoles: [], problem: 'NOTHING_TO_POST' });
  });

  const sale = { number: 'AF-0001', name: 'Laptop', kind: 'SALE' as const, cost: '4800.00', accumulated: '1200.00', assetAccountId: 'asset', accumulatedAccountId: 'acc', counterAccountId: 'bank', costCenterId: 'cc' };

  it('books a gain: price + accumulated above the cost', () => {
    expect(disposalResult('4800.00', '1200.00', '4000.00').toString()).toBe('400.00');
    const built = disposalEntry({ ...sale, price: '4000.00' }, resolve);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry.lines.map((line) => [line.accountId, line.debit, line.credit])).toEqual([
      ['acc', '1200.00', '0.00'],
      ['bank', '4000.00', '0.00'],
      ['asset', '0.00', '4800.00'],
      ['gain', '0.00', '400.00'],
    ]);
  });

  it('books a loss: price + accumulated below the cost', () => {
    const built = disposalEntry({ ...sale, price: '3000.00' }, resolve);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry.lines.map((line) => [line.accountId, line.debit, line.credit])).toContainEqual(['loss', '600.00', '0.00']);
    expect(entryTotals(built.entry.lines).debit).toBe(entryTotals(built.entry.lines).credit);
  });

  it('books no result line when price + accumulated equals the cost', () => {
    const built = disposalEntry({ ...sale, price: '3600.00' }, resolve);
    expect(built.ok && built.entry.lines.map((line) => line.accountId)).toEqual(['acc', 'bank', 'asset']);
  });

  it('a disposal without sale writes off the book value as a loss', () => {
    const built = disposalEntry({ ...sale, kind: 'DISPOSAL', price: '0.00', counterAccountId: null }, resolve);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entry.lines.map((line) => [line.accountId, line.debit, line.credit])).toEqual([
      ['acc', '1200.00', '0.00'],
      ['asset', '0.00', '4800.00'],
      ['loss', '3600.00', '0.00'],
    ]);
  });

  it('waits for the result roles when they have no account', () => {
    const built = disposalEntry({ ...sale, price: '4000.00' }, (role) => (role === 'assets.disposal-gain' ? null : 'x'));
    expect(built).toEqual({ ok: false, missingRoles: ['assets.disposal-gain'] });
  });
});

describe('state machines', () => {
  it('an asset depreciates, can finish and leaves the books by disposal or sale', () => {
    expect(fixedAssetMachine.next('ACTIVE', 'fullyDepreciate')).toBe('FULLY_DEPRECIATED');
    expect(fixedAssetMachine.next('FULLY_DEPRECIATED', 'reactivate')).toBe('ACTIVE');
    expect(fixedAssetMachine.next('ACTIVE', 'sell')).toBe('SOLD');
    expect(fixedAssetMachine.next('FULLY_DEPRECIATED', 'dispose')).toBe('DISPOSED');
    expect(fixedAssetMachine.can('SOLD', 'dispose')).toBe(false);
    expect(fixedAssetMachine.can('DISPOSED', 'sell')).toBe(false);
  });

  it('a run can only be cancelled once', () => {
    expect(depreciationRunMachine.next('POSTED', 'cancel')).toBe('CANCELLED');
    expect(depreciationRunMachine.can('CANCELLED', 'cancel')).toBe(false);
  });
});

describe('the DEPRECIATION_POSTED close item', () => {
  const facts = (depreciation: MonthCloseFacts['depreciation']): MonthCloseFacts => ({
    period: '2026-03',
    status: 'OPEN',
    endDate: '2026-03-31',
    previous: null,
    startDate: null,
    waitingCount: 0,
    draftCount: 0,
    vatStatus: null,
    vatDocumentCount: 0,
    depreciation,
  });
  const item = (depreciation: MonthCloseFacts['depreciation'], required = false) =>
    monthCloseChecklist(facts(depreciation), { closeRequiresVatPeriod: false, closeRequiresDepreciation: required }, '2026-04-02').items.find((entry) => entry.key === 'DEPRECIATION_POSTED');

  it('is not applicable without depreciable assets or without facts', () => {
    expect(item({ depreciableAssets: 0, posted: false })?.state).toBe('NOT_APPLICABLE');
    expect(item(undefined)?.state).toBe('NOT_APPLICABLE');
  });

  it('is OK once the run of the month is posted', () => {
    expect(item({ depreciableAssets: 3, posted: true })?.state).toBe('OK');
  });

  it('warns, or blocks with the setting, while the run is missing', () => {
    expect(item({ depreciableAssets: 2, posted: false })).toMatchObject({ state: 'WARNING', count: 2, linkTarget: 'FIXED_ASSETS', detail: '2 activos sin depreciar' });
    expect(item({ depreciableAssets: 1, posted: false }, true)).toMatchObject({ state: 'BLOCKER', detail: '1 activo sin depreciar' });
  });
});
