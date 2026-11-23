import {
  apportionImportCosts,
  ImportApportionmentError,
  importAverageCost,
  importCostBob,
  importCostLines,
  importFileTimeline,
  validateImportCosts,
  type ApportionItem,
  type ImportCostInput,
} from './purchasing-imports';
import { InvalidTransitionError, importFileMachine, purchaseOrderMachine } from './state-machine';

const cost = (over: Partial<ImportCostInput> = {}): ImportCostInput => ({ type: 'FREIGHT', concept: 'Flete marítimo', currency: 'USD', amount: '100.00', exchangeRate: '6.9600', ...over });

describe('importCostLines (CO-15)', () => {
  it('converts every cost to Bs with its own rate, Bs at 1,00', () => {
    expect(importCostBob('1000.00', '6.9600')).toBe('6960.00');
    expect(importCostBob('250.50', '1.0000')).toBe('250.50');
    const summary = importCostLines({
      fob: { currency: 'USD', amount: '6200.00', exchangeRate: '6.9600' },
      expenses: [cost({ amount: '800.00' }), cost({ type: 'DUTY', concept: 'Arancel', currency: 'BOB', amount: '4000.00', exchangeRate: '1.0000' })],
    });
    expect(summary.lines.map((line) => [line.type, line.amountBob])).toEqual([
      ['FOB', '43152.00'],
      ['FREIGHT', '5568.00'],
      ['DUTY', '4000.00'],
    ]);
    expect(summary.fobBob).toBe('43152.00');
    expect(summary.expensesBob).toBe('9568.00');
    expect(summary.totalBob).toBe('52720.00');
  });

  it('gives the percent over FOB of CO-15: Bs 10.347,32 over Bs 43.152,00 is 23,98 %', () => {
    const summary = importCostLines({
      fob: { currency: 'USD', amount: '6200.00', exchangeRate: '6.9600' },
      expenses: [cost({ amount: '1000.00', exchangeRate: '6.9600' }), cost({ type: 'DUTY', concept: 'Arancel', currency: 'BOB', amount: '3387.32', exchangeRate: '1.0000' })],
    });
    expect(summary.fobBob).toBe('43152.00');
    expect(summary.expensesBob).toBe('10347.32');
    // 10347.32 / 43152 = 0.239788…, which the screen prints as 23,98 %
    expect(summary.expensesOverFob).toBe('0.239788');
    expect(summary.totalBob).toBe('53499.32');
  });

  it('has no percent without FOB', () => {
    expect(importCostLines({ fob: { currency: 'USD', amount: '0.00', exchangeRate: '6.9600' }, expenses: [cost()] }).expensesOverFob).toBe('0.000000');
  });
});

describe('validateImportCosts (CO-15)', () => {
  const ok = { dui: 'DUI-2026-1', customsAgent: 'Agencia Andina', exchangeRate: '6.9600', costs: [cost()] };

  it('accepts a complete file', () => {
    expect(validateImportCosts(ok)).toEqual([]);
  });

  it('needs the DUI, the customs agent and the rate', () => {
    expect(validateImportCosts({ ...ok, dui: ' ' })).toEqual([{ field: 'dui', error: 'REQUIRED' }]);
    expect(validateImportCosts({ ...ok, customsAgent: '' })).toEqual([{ field: 'customsAgent', error: 'REQUIRED' }]);
    expect(validateImportCosts({ ...ok, exchangeRate: '' })).toEqual([{ field: 'exchangeRate', error: 'REQUIRED' }]);
    expect(validateImportCosts({ ...ok, exchangeRate: '0' })).toEqual([{ field: 'exchangeRate', error: 'INVALID' }]);
  });

  it('checks each cost: expense type, concept, amount above zero, rate, and 1,00 for Bs', () => {
    expect(validateImportCosts({ ...ok, costs: [cost({ type: 'FOB' })] })).toEqual([{ field: 'cost', index: 0, error: 'TYPE_INVALID' }]);
    expect(validateImportCosts({ ...ok, costs: [cost({ concept: ' ' })] })).toEqual([{ field: 'cost', index: 0, error: 'CONCEPT_REQUIRED' }]);
    expect(validateImportCosts({ ...ok, costs: [cost({ amount: '0.00' })] })).toEqual([{ field: 'cost', index: 0, error: 'AMOUNT_INVALID' }]);
    expect(validateImportCosts({ ...ok, costs: [cost({ exchangeRate: 'x' })] })).toEqual([{ field: 'cost', index: 0, error: 'RATE_INVALID' }]);
    expect(validateImportCosts({ ...ok, costs: [cost(), cost({ currency: 'BOB', exchangeRate: '6.9600' })] })).toEqual([{ field: 'cost', index: 1, error: 'BOB_RATE' }]);
    expect(validateImportCosts({ ...ok, costs: [cost({ currency: 'BOB', exchangeRate: '1.0000' })] })).toEqual([]);
  });
});

describe('apportionImportCosts (CO-16)', () => {
  const items: ApportionItem[] = [
    { id: 'a', productId: 'pa', quantity: 10, received: 10, fobUnit: '100.0000', weightKg: '2.000' },
    { id: 'b', productId: 'pb', quantity: 5, received: 0, fobUnit: '200.0000', weightKg: '10.000' },
  ];
  const base = { exchangeRate: '2.0000', items };

  it('by FOB value: a share proportional to the FOB, and the final cost is FOB × (1 + factor)', () => {
    // FOB Bs: a = 10 × 200 = 2000; b = 5 × 400 = 2000. Expenses Bs 400 → 200 each; factor 400 / 4000 = 10 %
    const result = apportionImportCosts({ ...base, basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', expensesBob: '400.00' });
    expect(result).toMatchObject({ fobBob: '4000.00', expensesBob: '400.00', factor: '0.100000' });
    expect(result.items.map((item) => [item.id, item.fobUnitBob, item.expensesBob, item.finalUnitCost])).toEqual([
      ['a', '200.0000', '200.00', '220.0000'],
      ['b', '400.0000', '200.00', '440.0000'],
    ]);
  });

  it('by weight: the share follows kilos × pieces', () => {
    // a = 10 × 2 = 20 kg; b = 5 × 10 = 50 kg → 400 × 20/70 = 114.29; 400 × 50/70 = 285.71
    const result = apportionImportCosts({ ...base, basis: 'WEIGHT', scope: 'ALL_PRODUCTS', expensesBob: '400.00' });
    expect(result.items.map((item) => item.expensesBob)).toEqual(['114.29', '285.71']);
    expect(result.items.map((item) => item.finalUnitCost)).toEqual(['211.4290', '457.1420']);
  });

  it('by quantity: the share follows the pieces', () => {
    // 10 and 5 pieces → 266.67 and 133.33
    const result = apportionImportCosts({ ...base, basis: 'QUANTITY', scope: 'ALL_PRODUCTS', expensesBob: '400.00' });
    expect(result.items.map((item) => item.expensesBob)).toEqual(['266.67', '133.33']);
  });

  it('never loses a cent: the shares add up to the expenses', () => {
    const odd = [
      { id: 'a', productId: 'pa', quantity: 1, received: 1, fobUnit: '1.0000', weightKg: null },
      { id: 'b', productId: 'pb', quantity: 1, received: 1, fobUnit: '1.0000', weightKg: null },
      { id: 'c', productId: 'pc', quantity: 1, received: 1, fobUnit: '1.0000', weightKg: null },
    ];
    const result = apportionImportCosts({ basis: 'QUANTITY', scope: 'ALL_PRODUCTS', items: odd, exchangeRate: '1.0000', expensesBob: '100.00' });
    expect(result.items.map((item) => item.expensesBob).sort()).toEqual(['33.33', '33.33', '33.34']);
  });

  it('only to the received pieces when asked: what has not arrived gets nothing', () => {
    // only a (10 received): the whole 400 goes to it; FOB 2000 → factor 20 %
    const result = apportionImportCosts({ ...base, basis: 'FOB_VALUE', scope: 'RECEIVED_ONLY', expensesBob: '400.00' });
    expect(result.items.map((item) => item.id)).toEqual(['a']);
    expect(result).toMatchObject({ fobBob: '2000.00', factor: '0.200000' });
    expect(result.items[0]).toMatchObject({ quantity: 10, expensesBob: '400.00', finalUnitCost: '240.0000' });
  });

  it('refuses the weight basis when a product has no weight, and a scope with nothing in it', () => {
    const missing = [{ ...items[0], weightKg: null }, items[1]];
    expect(() => apportionImportCosts({ ...base, items: missing, basis: 'WEIGHT', scope: 'ALL_PRODUCTS', expensesBob: '10.00' })).toThrow(ImportApportionmentError);
    try {
      apportionImportCosts({ ...base, items: missing, basis: 'WEIGHT', scope: 'ALL_PRODUCTS', expensesBob: '10.00' });
    } catch (error) {
      expect((error as ImportApportionmentError).code).toBe('WEIGHT_MISSING');
    }
    // the weight of a product that is out of scope does not matter
    expect(() => apportionImportCosts({ ...base, items: [items[0], { ...items[1], weightKg: null }], basis: 'WEIGHT', scope: 'RECEIVED_ONLY', expensesBob: '10.00' })).not.toThrow();
    expect(() => apportionImportCosts({ ...base, items: [items[1]], basis: 'FOB_VALUE', scope: 'RECEIVED_ONLY', expensesBob: '10.00' })).toThrow(ImportApportionmentError);
  });

  it('with no expenses the final cost is the FOB', () => {
    const result = apportionImportCosts({ ...base, basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', expensesBob: '0.00' });
    expect(result.factor).toBe('0.000000');
    expect(result.items.map((item) => item.finalUnitCost)).toEqual(['200.0000', '400.0000']);
  });
});

describe('importAverageCost (CO-16, CO-17)', () => {
  it('counts the received pieces once, at the final cost, over the stock that was there before them', () => {
    // 14 pieces now, 10 of them from this import; 4 before at 100; final 220 → (4 × 100 + 10 × 220) / 14 = 185.7143
    expect(importAverageCost(14, '100.0000', 10, '220.0000')).toBe('185.7143');
  });

  it('is the final cost when nothing else is in stock, or the product has no cost', () => {
    expect(importAverageCost(10, '100.0000', 10, '220.0000')).toBe('220.0000');
    expect(importAverageCost(14, null, 10, '220.0000')).toBe('220.0000');
    expect(importAverageCost(6, '100.0000', 10, '220.0000')).toBe('220.0000');
  });
});

describe('importFileTimeline (CO-14)', () => {
  const base = { dui: null, orderedDay: '2026-11-01', shippedDay: null, arrivedDay: null, receivedDay: null, closedDay: null };

  it('marks the steps before the current one done and the ones after it pending', () => {
    const steps = importFileTimeline({ ...base, status: 'SHIPPED', shippedDay: '2026-11-05' });
    expect(steps.map((step) => [step.key, step.state, step.date])).toEqual([
      ['ORDERED', 'done', '2026-11-01'],
      ['SHIPPED', 'current', '2026-11-05'],
      ['IN_CUSTOMS', 'pending', null],
      ['RECEIVED', 'pending', null],
      ['CLOSED', 'pending', null],
    ]);
  });

  it('says "DUI pendiente" under "En aduana" until the DUI is registered', () => {
    const arrived = { ...base, status: 'IN_CUSTOMS' as const, shippedDay: '2026-11-05', arrivedDay: '2026-11-10' };
    expect(importFileTimeline(arrived).find((step) => step.key === 'IN_CUSTOMS')).toMatchObject({ state: 'current', note: 'DUI pendiente' });
    expect(importFileTimeline({ ...arrived, dui: 'DUI-1' }).find((step) => step.key === 'IN_CUSTOMS')?.note).toBeNull();
    expect(importFileTimeline({ ...base, status: 'ORDERED' }).find((step) => step.key === 'IN_CUSTOMS')?.note).toBe('DUI pendiente');
  });

  it('closes everything when the file is closed, and stops a cancelled one as a warning where it was', () => {
    const closed = importFileTimeline({ ...base, status: 'CLOSED', dui: 'D', shippedDay: '2026-11-05', arrivedDay: '2026-11-10', receivedDay: '2026-11-12', closedDay: '2026-11-15' });
    expect(closed.map((step) => step.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
    const cancelled = importFileTimeline({ ...base, status: 'CANCELLED', shippedDay: '2026-11-05' });
    expect(cancelled.map((step) => step.state)).toEqual(['done', 'warning', 'pending', 'pending', 'pending']);
    expect(cancelled.every((step) => step.note === null)).toBe(true);
  });
});

describe('importFileMachine', () => {
  it('goes ordered → shipped → in customs, and is received from any open step', () => {
    expect(importFileMachine.next('ORDERED', 'ship')).toBe('SHIPPED');
    expect(importFileMachine.next('SHIPPED', 'arrive')).toBe('IN_CUSTOMS');
    for (const from of ['ORDERED', 'SHIPPED', 'IN_CUSTOMS'] as const) expect(importFileMachine.next(from, 'receive')).toBe('RECEIVED');
  });

  it('closes a received file and cannot go back', () => {
    expect(importFileMachine.next('RECEIVED', 'confirmCosts')).toBe('CLOSED');
    expect(() => importFileMachine.next('CLOSED', 'confirmCosts')).toThrow(InvalidTransitionError);
    expect(() => importFileMachine.next('ORDERED', 'confirmCosts')).toThrow(InvalidTransitionError);
    expect(() => importFileMachine.next('IN_CUSTOMS', 'ship')).toThrow(InvalidTransitionError);
    expect(importFileMachine.events('CLOSED')).toEqual([]);
  });

  it('cancels only an open file that nothing arrived for', () => {
    for (const from of ['ORDERED', 'SHIPPED', 'IN_CUSTOMS'] as const) expect(importFileMachine.next(from, 'cancel')).toBe('CANCELLED');
    for (const from of ['RECEIVED', 'CLOSED', 'CANCELLED'] as const) expect(() => importFileMachine.next(from, 'cancel')).toThrow(InvalidTransitionError);
  });

  it('cancelling the file of an order in import cancels the order', () => {
    expect(purchaseOrderMachine.next('IN_IMPORT', 'cancelImport')).toBe('CANCELLED');
    expect(purchaseOrderMachine.next('IN_IMPORT', 'closeImport')).toBe('RECEIVED');
    expect(purchaseOrderMachine.can('SENT', 'cancelImport')).toBe(false);
  });
});
