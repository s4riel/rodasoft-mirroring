/**
 * Import files (HU-COM-15, 16, 04, 17): a purchase order to a foreign supplier is followed through shipping and customs, its costs
 * are captured, apportioned to the products and, when confirmed, may revalue the weighted average cost. Pure rules (cost lines, the
 * apportionment, the timeline) plus the contracts of the API. Money is `Decimal`; expenses are split with `allocate` so no cent is lost.
 */
import { allocate, COST_SCALE, Decimal, MONEY_SCALE, type Currency, type CurrencyTotals } from './money';
import { APPORTIONMENT_BASES, APPORTIONMENT_SCOPES, type ApportionmentBasis, type ApportionmentScope } from './company-settings';
import { weightedAverageCost } from './purchasing-receipts';

export { APPORTIONMENT_BASES, APPORTIONMENT_SCOPES };
export type { ApportionmentBasis, ApportionmentScope };

export const IMPORT_FILE_STATUSES = ['ORDERED', 'SHIPPED', 'IN_CUSTOMS', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const;
export type ImportFileStatus = (typeof IMPORT_FILE_STATUSES)[number];

/** The kinds of cost of CO-15. FOB is the goods themselves (the base); the other five are the expenses that go on top. */
export const IMPORT_COST_TYPES = ['FOB', 'FREIGHT', 'INSURANCE', 'DUTY', 'CUSTOMS_AGENT', 'LOCAL'] as const;
export type ImportCostType = (typeof IMPORT_COST_TYPES)[number];
/** The types a user enters: FOB comes from the lines of the order, never typed. */
export const IMPORT_EXPENSE_TYPES: readonly ImportCostType[] = ['FREIGHT', 'INSURANCE', 'DUTY', 'CUSTOMS_AGENT', 'LOCAL'];

/** CO-17: revalue the average cost of the products ("Actualizar costo promedio") or keep the current one ("Mantener costo actual"). */
export const COST_DECISIONS = ['UPDATE', 'KEEP'] as const;
export type CostDecision = (typeof COST_DECISIONS)[number];

export const IMPORT_DUI_MAX = 40;
export const IMPORT_CUSTOMS_AGENT_MAX = 120;
export const IMPORT_COST_CONCEPT_MAX = 120;
export const IMPORT_COSTS_MAX = 50;
export const IMPORT_COMMENT_MAX = 500;
/** `IMP-007` closed files and ones in progress are listed by the period of their order date. */
export const IMPORT_FILE_OPEN_STATUSES: readonly ImportFileStatus[] = ['ORDERED', 'SHIPPED', 'IN_CUSTOMS', 'RECEIVED'];

// ── Cost lines (CO-15) ──

export interface ImportCostInput {
  type: ImportCostType;
  concept: string;
  currency: Currency;
  amount: string;
  /** Bs per unit of the currency; `1` for Bs. */
  exchangeRate: string;
}

export interface ImportCostLine extends ImportCostInput {
  /** `amount × exchangeRate`, in Bs, to cents. */
  amountBob: string;
}

export interface ImportCostSummary {
  lines: ImportCostLine[];
  /** The goods in Bs: the base. */
  fobBob: string;
  /** Freight, insurance, duty, customs agent and local costs, in Bs. */
  expensesBob: string;
  /** `fobBob + expensesBob`. */
  totalBob: string;
  /** Expenses over the FOB, as a fraction with six decimals (`0.239800` is 23,98 %); `0.000000` without FOB. */
  expensesOverFob: string;
}

/** The Bs value of one cost: the amount times its own rate (a Bs cost has rate 1). */
export function importCostBob(amount: string, exchangeRate: string): string {
  return Decimal.of(amount, MONEY_SCALE).mul(Decimal.of(exchangeRate, COST_SCALE), MONEY_SCALE).toString();
}

/**
 * The lines of CO-15: the FOB of the goods first (the lines of the order, each at the rate of the file) and then each expense with its own
 * rate. Totals in Bs; the percent over FOB is expenses ÷ FOB (Bs 10.347,32 ÷ Bs 43.152,00 = 23,98 %).
 */
export function importCostLines(input: { fob: { currency: Currency; amount: string; exchangeRate: string }; expenses: readonly ImportCostInput[] }): ImportCostSummary {
  const fobLine: ImportCostLine = { type: 'FOB', concept: 'Mercadería FOB', currency: input.fob.currency, amount: input.fob.amount, exchangeRate: input.fob.exchangeRate, amountBob: importCostBob(input.fob.amount, input.fob.exchangeRate) };
  const expenseLines = input.expenses.map((cost): ImportCostLine => ({ ...cost, amountBob: importCostBob(cost.amount, cost.exchangeRate) }));
  const fob = Decimal.of(fobLine.amountBob);
  const expenses = expenseLines.reduce((sum, line) => sum.add(Decimal.of(line.amountBob)), Decimal.zero(MONEY_SCALE));
  return {
    lines: [fobLine, ...expenseLines],
    fobBob: fob.toString(),
    expensesBob: expenses.toString(),
    totalBob: fob.add(expenses).toString(),
    expensesOverFob: fob.isZero() ? '0.000000' : expenses.div(fob, 6).toString(),
  };
}

export type ImportCostError =
  | { field: 'dui'; error: 'REQUIRED' | 'TOO_LONG' }
  | { field: 'customsAgent'; error: 'REQUIRED' | 'TOO_LONG' }
  | { field: 'exchangeRate'; error: 'REQUIRED' | 'INVALID' }
  | { field: 'costs'; error: 'TOO_MANY' }
  | { field: 'cost'; index: number; error: 'TYPE_INVALID' | 'CONCEPT_REQUIRED' | 'AMOUNT_INVALID' | 'RATE_INVALID' | 'BOB_RATE' };

/** The checks of CO-15: DUI, customs agent and rate are required; every expense has a type, a concept, an amount above zero and a rate (1 for Bs). */
export function validateImportCosts(input: { dui: string; customsAgent: string; exchangeRate: string; costs: readonly ImportCostInput[] }): ImportCostError[] {
  const errors: ImportCostError[] = [];
  const dui = input.dui?.trim() ?? '';
  if (!dui) errors.push({ field: 'dui', error: 'REQUIRED' });
  else if (dui.length > IMPORT_DUI_MAX) errors.push({ field: 'dui', error: 'TOO_LONG' });
  const agent = input.customsAgent?.trim() ?? '';
  if (!agent) errors.push({ field: 'customsAgent', error: 'REQUIRED' });
  else if (agent.length > IMPORT_CUSTOMS_AGENT_MAX) errors.push({ field: 'customsAgent', error: 'TOO_LONG' });
  const rate = input.exchangeRate?.trim() ?? '';
  if (!rate) errors.push({ field: 'exchangeRate', error: 'REQUIRED' });
  else if (!/^\d{1,6}(\.\d{1,4})?$/.test(rate) || Decimal.of(rate).isZero()) errors.push({ field: 'exchangeRate', error: 'INVALID' });
  if (input.costs.length > IMPORT_COSTS_MAX) errors.push({ field: 'costs', error: 'TOO_MANY' });
  input.costs.forEach((cost, index) => {
    if (!IMPORT_EXPENSE_TYPES.includes(cost.type)) errors.push({ field: 'cost', index, error: 'TYPE_INVALID' });
    if (!cost.concept?.trim() || cost.concept.trim().length > IMPORT_COST_CONCEPT_MAX) errors.push({ field: 'cost', index, error: 'CONCEPT_REQUIRED' });
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(cost.amount ?? '') || Decimal.of(cost.amount).isZero()) errors.push({ field: 'cost', index, error: 'AMOUNT_INVALID' });
    if (!/^\d{1,6}(\.\d{1,4})?$/.test(cost.exchangeRate ?? '') || Decimal.of(cost.exchangeRate).isZero()) errors.push({ field: 'cost', index, error: 'RATE_INVALID' });
    else if (cost.currency === 'BOB' && !Decimal.of(cost.exchangeRate, COST_SCALE).eq(Decimal.of('1', COST_SCALE))) errors.push({ field: 'cost', index, error: 'BOB_RATE' });
  });
  return errors;
}

// ── Apportionment (CO-16) ──

export interface ApportionItem {
  id: string;
  productId: string;
  /** Pieces on the order. */
  quantity: number;
  /** Pieces that arrived so far. */
  received: number;
  /** Unit FOB in the currency of the order. */
  fobUnit: string;
  weightKg: string | null;
}

export interface ApportionedItem {
  id: string;
  productId: string;
  /** The pieces the expenses are split over: the ordered ones, or only the received ones. */
  quantity: number;
  fobUnitBob: string;
  fobTotalBob: string;
  /** This product's share of the expenses, in Bs. */
  expensesBob: string;
  /** `(FOB + expenses) ÷ pieces`, in Bs, four decimals. */
  finalUnitCost: string;
}

export interface Apportionment {
  items: ApportionedItem[];
  fobBob: string;
  expensesBob: string;
  /** Expenses over the FOB of the products it covers (`0.239800` = 23,98 %), six decimals. */
  factor: string;
}

export type ApportionmentError = 'WEIGHT_MISSING' | 'NOTHING_TO_APPORTION';

export class ImportApportionmentError extends Error {
  constructor(readonly code: ApportionmentError) {
    super(`Import apportionment refused: ${code}`);
    this.name = 'ImportApportionmentError';
  }
}

/**
 * Splits the expenses of an import between its products (CO-16). The base is FOB value, weight or pieces; the scope is every product or
 * only the pieces already received. `allocate` hands out the cents by largest remainder, so the shares add up to the expenses exactly.
 * The final cost of a unit is its FOB plus its share, over its pieces. By weight, every product in scope needs one.
 */
export function apportionImportCosts(input: {
  basis: ApportionmentBasis;
  scope: ApportionmentScope;
  items: readonly ApportionItem[];
  exchangeRate: string;
  expensesBob: string;
}): Apportionment {
  const rate = Decimal.of(input.exchangeRate, COST_SCALE);
  const covered = input.items
    .map((item) => ({ item, pieces: input.scope === 'RECEIVED_ONLY' ? item.received : item.quantity }))
    .filter((entry) => entry.pieces > 0);
  if (covered.length === 0) throw new ImportApportionmentError('NOTHING_TO_APPORTION');

  const rows = covered.map(({ item, pieces }) => {
    const fobUnitBob = Decimal.of(item.fobUnit, COST_SCALE).mul(rate, COST_SCALE);
    return { item, pieces, fobUnitBob, fobTotalBob: fobUnitBob.mul(pieces, MONEY_SCALE) };
  });
  const weights = rows.map((row) => {
    if (input.basis === 'QUANTITY') return Decimal.of(row.pieces, COST_SCALE);
    if (input.basis === 'WEIGHT') {
      if (row.item.weightKg === null || Decimal.of(row.item.weightKg, 3).isZero()) throw new ImportApportionmentError('WEIGHT_MISSING');
      return Decimal.of(row.item.weightKg, 3).mul(row.pieces, COST_SCALE);
    }
    return row.fobTotalBob;
  });
  const expenses = Decimal.of(input.expensesBob, MONEY_SCALE);
  if (weights.every((weight) => weight.isZero())) throw new ImportApportionmentError('NOTHING_TO_APPORTION');
  const shares = expenses.isZero() ? weights.map(() => Decimal.zero(MONEY_SCALE)) : allocate(expenses, weights);

  const fobBob = rows.reduce((sum, row) => sum.add(row.fobTotalBob), Decimal.zero(MONEY_SCALE));
  return {
    items: rows.map((row, index) => ({
      id: row.item.id,
      productId: row.item.productId,
      quantity: row.pieces,
      fobUnitBob: row.fobUnitBob.toString(),
      fobTotalBob: row.fobTotalBob.toString(),
      expensesBob: shares[index].toString(),
      finalUnitCost: row.fobTotalBob.add(shares[index]).div(row.pieces, COST_SCALE).toString(),
    })),
    fobBob: fobBob.toString(),
    expensesBob: expenses.toString(),
    factor: fobBob.isZero() ? '0.000000' : expenses.div(fobBob, 6).toString(),
  };
}

/**
 * The weighted average cost of a product once its pieces of this import are revalued: the stock now already counts the received pieces
 * (they entered at the provisional cost, which never touched the average), so they are taken out and counted once at the final cost.
 */
export function importAverageCost(stockNow: number, currentCost: string | null, receivedPieces: number, finalUnitCost: string): string {
  return weightedAverageCost(Math.max(0, stockNow - receivedPieces), currentCost, receivedPieces, finalUnitCost);
}

// ── Timeline (CO-14) ──

export type ImportTimelineKey = 'ORDERED' | 'SHIPPED' | 'IN_CUSTOMS' | 'RECEIVED' | 'CLOSED';
export type ImportTimelineState = 'done' | 'current' | 'warning' | 'pending';

export interface ImportTimelineStep {
  key: ImportTimelineKey;
  state: ImportTimelineState;
  /** `YYYY-MM-DD` of the step, when it happened. */
  date: string | null;
  /** "DUI pendiente" under "En aduana" while the customs declaration is not registered. */
  note: string | null;
}

/**
 * "Orden enviada → Embarcado → En aduana → Recibido → Cerrado". The steps before the current one are done and the ones after it pending;
 * a cancelled file stops where it was and shows it as a warning. "En aduana" says the DUI is pending until it is registered.
 */
export function importFileTimeline(input: { status: ImportFileStatus; dui: string | null; orderedDay: string; shippedDay: string | null; arrivedDay: string | null; receivedDay: string | null; closedDay: string | null }): ImportTimelineStep[] {
  const keys: ImportTimelineKey[] = ['ORDERED', 'SHIPPED', 'IN_CUSTOMS', 'RECEIVED', 'CLOSED'];
  const dates: Record<ImportTimelineKey, string | null> = { ORDERED: input.orderedDay, SHIPPED: input.shippedDay, IN_CUSTOMS: input.arrivedDay, RECEIVED: input.receivedDay, CLOSED: input.closedDay };
  const index = input.status === 'CANCELLED' ? lastReached(dates) : keys.indexOf(input.status);
  // the customs declaration is still to come while the file has not passed customs and has not been cancelled
  const customsPending = input.status === 'ORDERED' || input.status === 'SHIPPED' || input.status === 'IN_CUSTOMS';
  const stop: ImportTimelineState = input.status === 'CANCELLED' ? 'warning' : input.status === 'CLOSED' ? 'done' : 'current';
  return keys.map((key, position) => ({
    key,
    state: position < index ? 'done' : position === index ? stop : 'pending',
    date: position <= index ? dates[key] : null,
    note: key === 'IN_CUSTOMS' && input.dui === null && customsPending ? 'DUI pendiente' : null,
  }));
}

function lastReached(dates: Record<ImportTimelineKey, string | null>): number {
  const keys: ImportTimelineKey[] = ['ORDERED', 'SHIPPED', 'IN_CUSTOMS', 'RECEIVED', 'CLOSED'];
  let last = 0;
  keys.forEach((key, position) => {
    if (dates[key] !== null) last = position;
  });
  return last;
}

// ── Contracts ──

export interface ImportFileListQuery {
  q?: string;
  supplierId?: string;
  status?: ImportFileStatus;
  /** `YYYY-MM` of the order date. */
  period?: string;
  page?: number;
  pageSize?: number;
}

export interface ImportFileListItem {
  id: string;
  number: string;
  orderId: string;
  orderNumber: string;
  supplierId: string;
  supplierName: string;
  currency: Currency;
  /** FOB of the goods in the currency of the order. */
  fobTotal: string;
  status: ImportFileStatus;
  /** Instant the file was opened. */
  createdAt: string;
}

export interface ImportFileListResponse {
  items: ImportFileListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** FOB of the files that match, one total per currency, never converted. */
  totals: CurrencyTotals;
  /** True when the company has no file at all (not only none that match). */
  empty: boolean;
}

export type ImportCostStatus = 'PENDING' | 'SAVED' | 'CONFIRMED';

export interface ImportFileItemRow {
  id: string;
  productId: string;
  code: string;
  name: string;
  quantity: number;
  received: number;
  fobUnit: string;
  fobTotal: string;
  weightKg: string | null;
  /** "Recibido" once every piece arrived, "En aduana" while pieces are pending. */
  state: 'RECEIVED' | 'PENDING';
  /** Only after the confirmation. */
  expensesBob: string | null;
  finalUnitCost: string | null;
}

export interface ImportCostRow {
  id: string;
  type: ImportCostType;
  concept: string;
  currency: Currency;
  amount: string;
  exchangeRate: string;
  amountBob: string;
}

export interface ImportFileDetail {
  id: string;
  number: string;
  status: ImportFileStatus;
  order: { id: string; number: string; status: string };
  supplier: { id: string; name: string };
  currency: Currency;
  exchangeRate: string;
  dui: string | null;
  customsAgent: string | null;
  fobTotal: string;
  items: ImportFileItemRow[];
  costs: ImportCostRow[];
  summary: ImportCostSummary;
  costStatus: ImportCostStatus;
  receipts: { id: string; number: string; status: string }[];
  timeline: ImportTimelineStep[];
  basis: ApportionmentBasis | null;
  scope: ApportionmentScope | null;
  factor: string | null;
  costDecision: CostDecision | null;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  canShip: boolean;
  canArrive: boolean;
  canCancel: boolean;
  /** "Registrar costos": the file is not closed or cancelled. */
  canEditCosts: boolean;
  canConfirm: boolean;
}

export interface ImportCostsRequest {
  dui: string;
  customsAgent: string;
  /** Bs per unit of the currency of the order. */
  exchangeRate: string;
  costs: ImportCostInput[];
  expectedUpdatedAt: string;
}

export interface ApportionmentQuery {
  basis: ApportionmentBasis;
  scope: ApportionmentScope;
  branchId?: string;
}

export interface ApportionmentPreviewRow extends ApportionedItem {
  code: string;
  name: string;
  received: number;
  /** Visible only with `inventory.costs.view`. */
  currentCost: string | null;
  stock: number;
  newAverage: string | null;
}

export interface ApportionmentPreview {
  basis: ApportionmentBasis;
  scope: ApportionmentScope;
  branch: { id: string; name: string } | null;
  items: ApportionmentPreviewRow[];
  fobBob: string;
  expensesBob: string;
  factor: string;
  canViewCosts: boolean;
}

export interface ImportConfirmRequest {
  basis: ApportionmentBasis;
  scope: ApportionmentScope;
  branchId: string;
  decision: CostDecision;
  comment?: string | null;
  expectedUpdatedAt: string;
}

export interface ImportBranchOption {
  id: string;
  name: string;
}
