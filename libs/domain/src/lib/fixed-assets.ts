/**
 * Fixed assets (HU-CON-29, HU-CON-30): the DS 24051 categories, the straight-line depreciation by month, the asset card and the entries of an
 * acquisition, a monthly run and a disposal. Pure rules, money is `Decimal`; the API reads the records and the worker books the entries.
 */
import type { EntryLineDraft } from './accounting-entries';
import type { BuildResult, RoleResolver } from './accounting-postings';
import { Decimal } from './money';

// ── Numbering ──

/** The gap-free series of fixed assets, per company: `AF-0001`. */
export const FIXED_ASSET_SERIES = { key: 'FIXED_ASSET', prefix: 'AF-', digits: 4 } as const;

export function formatFixedAssetNumber(sequence: number): string {
  return `${FIXED_ASSET_SERIES.prefix}${String(sequence).padStart(FIXED_ASSET_SERIES.digits, '0')}`;
}

// ── Vocabulary ──

export const ASSET_ACQUISITION_SOURCES = ['PURCHASE_INVOICE', 'EXISTING', 'OTHER'] as const;
export type AssetAcquisitionSource = (typeof ASSET_ACQUISITION_SOURCES)[number];
export const ASSET_ACQUISITION_SOURCE_LABELS: Record<AssetAcquisitionSource, string> = {
  PURCHASE_INVOICE: 'Factura de compra',
  EXISTING: 'Activo existente (saldo de apertura)',
  OTHER: 'Otra contrapartida',
};

export const FIXED_ASSET_STATUSES = ['ACTIVE', 'FULLY_DEPRECIATED', 'DISPOSED', 'SOLD'] as const;
export type FixedAssetStatus = (typeof FIXED_ASSET_STATUSES)[number];
export const FIXED_ASSET_STATUS_LABELS: Record<FixedAssetStatus, string> = {
  ACTIVE: 'Activo',
  FULLY_DEPRECIATED: 'Depreciado',
  DISPOSED: 'Dado de baja',
  SOLD: 'Vendido',
};

export const DEPRECIATION_RUN_STATUSES = ['POSTED', 'CANCELLED'] as const;
export type DepreciationRunStatus = (typeof DEPRECIATION_RUN_STATUSES)[number];
export const DEPRECIATION_RUN_STATUS_LABELS: Record<DepreciationRunStatus, string> = { POSTED: 'Contabilizada', CANCELLED: 'Anulada' };

export const DISPOSAL_KINDS = ['DISPOSAL', 'SALE'] as const;
export type DisposalKind = (typeof DISPOSAL_KINDS)[number];
export const DISPOSAL_KIND_LABELS: Record<DisposalKind, string> = { DISPOSAL: 'Baja', SALE: 'Venta' };

export const ASSET_PAGE_SIZE_DEFAULT = 25;
export const ASSET_PAGE_SIZE_MAX = 100;
export const ASSET_NAME_MAX = 120;
export const ASSET_DESCRIPTION_MAX = 500;
export const ASSET_RESPONSIBLE_MAX = 120;
export const ASSET_CATEGORY_CODE_MAX = 20;
export const ASSET_CATEGORY_NAME_MAX = 80;
export const ASSET_REASON_MIN = 10;
export const ASSET_REASON_MAX = 500;
/** Longest schedule the card projects (a 40-year building is 480 months). */
export const ASSET_SCHEDULE_MAX_MONTHS = 600;

/** The roles of the disposal result accounts (HU-CON-30). The accounts of each category are read directly from the category. */
export const ASSET_DISPOSAL_GAIN_ROLE = 'assets.disposal-gain';
export const ASSET_DISPOSAL_LOSS_ROLE = 'assets.disposal-loss';

// ── DS 24051 categories ──

export interface AssetCategorySeed {
  code: string;
  name: string;
  usefulLifeYears: number | null;
  /** Yearly rate in percent; 0 for land. */
  ratePercent: string;
  depreciable: boolean;
  /** Codes of the seeded chart accounts. */
  assetAccountCode: string;
  accumulatedAccountCode: string | null;
}

/** The categories of the annex of DS 24051 with the accounts of the standard chart (`accounting-seed.ts`). */
export const DS24051_CATEGORIES: readonly AssetCategorySeed[] = [
  { code: 'BUILDINGS', name: 'Edificaciones', usefulLifeYears: 40, ratePercent: '2.50', depreciable: true, assetAccountCode: '1.2.1.02', accumulatedAccountCode: '1.2.2.02' },
  { code: 'FURNITURE', name: 'Muebles y enseres', usefulLifeYears: 10, ratePercent: '10.00', depreciable: true, assetAccountCode: '1.2.1.03', accumulatedAccountCode: '1.2.2.03' },
  { code: 'MACHINERY', name: 'Maquinaria', usefulLifeYears: 8, ratePercent: '12.50', depreciable: true, assetAccountCode: '1.2.1.06', accumulatedAccountCode: '1.2.2.06' },
  { code: 'VEHICLES', name: 'Vehículos', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountCode: '1.2.1.05', accumulatedAccountCode: '1.2.2.05' },
  { code: 'COMPUTERS', name: 'Equipos de computación', usefulLifeYears: 4, ratePercent: '25.00', depreciable: true, assetAccountCode: '1.2.1.04', accumulatedAccountCode: '1.2.2.04' },
  { code: 'TOOLS', name: 'Herramientas', usefulLifeYears: 4, ratePercent: '25.00', depreciable: true, assetAccountCode: '1.2.1.07', accumulatedAccountCode: '1.2.2.07' },
  { code: 'LAND', name: 'Terrenos', usefulLifeYears: null, ratePercent: '0.00', depreciable: false, assetAccountCode: '1.2.1.01', accumulatedAccountCode: null },
];

/** The accounts the disposal needs and the standard chart did not have; the seed and the provisioning add them. */
export const ASSET_DISPOSAL_ACCOUNT_CODES = { gain: '4.3.1.03', loss: '5.2.2.07' } as const;

// ── Months ──

/** `YYYY-MM` shifted by `months` (negative goes back). */
export function addMonths(period: string, months: number): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) + months;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The month a `YYYY-MM-DD` day belongs to. */
export const periodOfDay = (day: string): string => day.slice(0, 7);

/** Last calendar day of a month, `YYYY-MM-DD`. */
export function lastDayOfPeriod(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** A month can be depreciated from its last day on: the run is dated that day, so it never books into the future. */
export const periodReachedLastDay = (period: string, today: string): boolean => today >= lastDayOfPeriod(period);

/** Depreciation starts the month AFTER the acquisition (so an acquisition on the last day of a month starts the next one). */
export const depreciationStartPeriod = (acquisitionDay: string): string => addMonths(periodOfDay(acquisitionDay), 1);

// ── Depreciation ──

const money = (value: string | Decimal): Decimal => (typeof value === 'string' ? Decimal.of(value) : value);

/** What the depreciation of one asset needs; amounts are decimal strings in Bs. */
export interface DepreciableAsset {
  id: string;
  acquisitionValue: string;
  residualValue: string;
  /** Yearly rate in percent of its category. */
  ratePercent: string;
  depreciable: boolean;
  /** `YYYY-MM`, the first month that depreciates. */
  startPeriod: string;
  accumulatedAtStart: string;
  /** The posted lines of earlier runs. */
  posted: readonly { period: string; amount: string }[];
  status: FixedAssetStatus;
  /** `YYYY-MM-DD`; set once the asset left the books. */
  disposedAt?: string | null;
}

/** The base that gets depreciated over its life: the value less the residual value. */
export const depreciableBase = (asset: Pick<DepreciableAsset, 'acquisitionValue' | 'residualValue'>): Decimal => money(asset.acquisitionValue).sub(money(asset.residualValue));

/** Accumulated depreciation before `period` starts: the opening amount plus every posted line of an earlier month. */
export function accumulatedBefore(asset: Pick<DepreciableAsset, 'accumulatedAtStart' | 'posted'>, period: string): Decimal {
  return asset.posted.filter((line) => line.period < period).reduce((sum, line) => sum.add(money(line.amount)), money(asset.accumulatedAtStart));
}

/** The straight-line amount of one month: base × rate / 12, to the cent. */
export const exactMonthly = (asset: Pick<DepreciableAsset, 'acquisitionValue' | 'residualValue' | 'ratePercent'>): Decimal => depreciableBase(asset).mul(Decimal.of(asset.ratePercent, 4), 6).div(1200, 2);

/**
 * The depreciation of `period` for an asset: straight line from its start month, capped at what is left to depreciate. The last month takes the rest:
 * when what would remain after a regular month is less than half a month, this month absorbs it, so the rounding of the cents never leaves a stub month.
 * Zero for land, before the start month, from the month it left the books, and once it is fully depreciated.
 */
export function monthlyDepreciation(asset: DepreciableAsset, period: string): Decimal {
  const zero = Decimal.zero();
  if (!asset.depreciable || money(asset.ratePercent).isZero() || period < asset.startPeriod) return zero;
  if (asset.disposedAt && periodOfDay(asset.disposedAt) <= period) return zero;
  const remaining = depreciableBase(asset).sub(accumulatedBefore(asset, period));
  if (remaining.isNegative() || remaining.isZero()) return zero;
  const regular = exactMonthly(asset);
  if (regular.isZero()) return zero;
  if (remaining.cmp(regular) <= 0) return remaining;
  const leftover = remaining.sub(regular);
  return leftover.cmp(regular.div(2, 2)) < 0 ? remaining : regular;
}

/** Whether the asset still has something to depreciate in `period` (a posted run for that month is expected to include it). */
export const needsDepreciation = (asset: DepreciableAsset, period: string): boolean => !monthlyDepreciation(asset, period).isZero();

export interface DepreciationLine {
  assetId: string;
  amount: string;
  accumulatedAfter: string;
  bookValueAfter: string;
}

export interface DepreciationPreview {
  period: string;
  lines: DepreciationLine[];
  total: string;
}

/** The lines a run of `period` would post; assets with nothing to depreciate are left out. */
export function depreciationPreview(assets: readonly DepreciableAsset[], period: string): DepreciationPreview {
  const lines: DepreciationLine[] = [];
  let total = Decimal.zero();
  for (const asset of assets) {
    const amount = monthlyDepreciation(asset, period);
    if (amount.isZero()) continue;
    const accumulatedAfter = accumulatedBefore(asset, period).add(amount);
    lines.push({ assetId: asset.id, amount: amount.toString(), accumulatedAfter: accumulatedAfter.toString(), bookValueAfter: money(asset.acquisitionValue).sub(accumulatedAfter).toString() });
    total = total.add(amount);
  }
  return { period, lines, total: total.toString() };
}

/**
 * The first month up to `upTo` in which the asset should have depreciated and has no posted line, or null when it is up to date (or fully depreciated).
 * A disposal needs it to be null for the month before the disposal.
 */
export function firstUnpostedPeriod(asset: DepreciableAsset, upTo: string): string | null {
  const postedPeriods = new Map(asset.posted.map((line) => [line.period, money(line.amount)]));
  let accumulated = money(asset.accumulatedAtStart);
  let period = asset.startPeriod;
  for (let i = 0; i < ASSET_SCHEDULE_MAX_MONTHS && period <= upTo; i++) {
    const expected = monthlyDepreciation({ ...asset, accumulatedAtStart: accumulated.toString(), posted: [], disposedAt: null }, period);
    if (expected.isZero()) return null;
    const posted = postedPeriods.get(period);
    if (!posted) return period;
    accumulated = accumulated.add(posted);
    period = addMonths(period, 1);
  }
  return null;
}

export interface ScheduleRow {
  period: string;
  amount: string;
  accumulatedAfter: string;
  bookValueAfter: string;
}

export interface AssetCardFigures {
  accumulated: string;
  bookValue: string;
  /** What is still to depreciate down to the residual value. */
  remaining: string;
  /** The months to come, from the first one not posted yet to the end of its life. */
  schedule: ScheduleRow[];
}

/** Accumulated depreciation, book value and the schedule of an asset given what was posted so far. */
export function assetCard(asset: DepreciableAsset): AssetCardFigures {
  const accumulated = accumulatedBefore(asset, '9999-12');
  const bookValue = money(asset.acquisitionValue).sub(accumulated);
  const base = depreciableBase(asset);
  const remaining = base.sub(accumulated);
  const schedule: ScheduleRow[] = [];
  if (asset.status === 'ACTIVE' && asset.depreciable) {
    const lastPosted = asset.posted.reduce((latest, line) => (line.period > latest ? line.period : latest), '');
    let period = lastPosted && addMonths(lastPosted, 1) > asset.startPeriod ? addMonths(lastPosted, 1) : asset.startPeriod;
    let running = accumulated;
    for (let i = 0; i < ASSET_SCHEDULE_MAX_MONTHS; i++) {
      // the projection depreciates as if every earlier month had been posted
      const projected: DepreciableAsset = { ...asset, accumulatedAtStart: running.toString(), posted: [] };
      const amount = monthlyDepreciation(projected, period);
      if (amount.isZero()) break;
      running = running.add(amount);
      schedule.push({ period, amount: amount.toString(), accumulatedAfter: running.toString(), bookValueAfter: money(asset.acquisitionValue).sub(running).toString() });
      period = addMonths(period, 1);
    }
  }
  return { accumulated: accumulated.toString(), bookValue: bookValue.toString(), remaining: remaining.isNegative() ? '0.00' : remaining.toString(), schedule };
}

// ── Validation ──

export type FixedAssetInputError =
  | 'NAME_REQUIRED'
  | 'NAME_TOO_LONG'
  | 'DESCRIPTION_TOO_LONG'
  | 'VALUE_INVALID'
  | 'RESIDUAL_INVALID'
  | 'DATE_INVALID'
  | 'RESPONSIBLE_REQUIRED'
  | 'COUNTER_ACCOUNT_REQUIRED'
  | 'ACCUMULATED_INVALID'
  | 'ACCUMULATED_DATE_REQUIRED'
  | 'RESIDUAL_ON_LAND'
  | 'PURCHASE_INVOICE_REQUIRED';

export interface FixedAssetInput {
  name: string;
  description?: string | null;
  acquisitionSource: AssetAcquisitionSource;
  acquisitionValue: string;
  residualValue?: string | null;
  responsibleUserId?: string | null;
  responsibleName?: string | null;
  counterAccountId?: string | null;
  purchaseInvoiceId?: string | null;
  accumulatedAtStart?: string | null;
  /** `EXISTING`: the day the opening accumulated depreciation covers. */
  accumulatedAsOf?: string | null;
  depreciable: boolean;
}

const amountOf = (text: string | null | undefined): Decimal | null => (text !== null && text !== undefined && /^\d+(\.\d{1,2})?$/.test(text.trim()) ? Decimal.of(text.trim()) : null);

/** The rules of an asset's data, in the order the form shows them. */
export function validateFixedAsset(input: FixedAssetInput): FixedAssetInputError[] {
  const errors: FixedAssetInputError[] = [];
  const name = input.name.trim();
  if (name === '') errors.push('NAME_REQUIRED');
  else if (name.length > ASSET_NAME_MAX) errors.push('NAME_TOO_LONG');
  if ((input.description ?? '').length > ASSET_DESCRIPTION_MAX) errors.push('DESCRIPTION_TOO_LONG');
  const value = amountOf(input.acquisitionValue);
  if (!value || value.isZero()) errors.push('VALUE_INVALID');
  const residual = input.residualValue ? amountOf(input.residualValue) : Decimal.zero();
  if (!residual || (value && residual.cmp(value) >= 0)) errors.push('RESIDUAL_INVALID');
  if (!input.depreciable && residual && !residual.isZero()) errors.push('RESIDUAL_ON_LAND');
  if (!input.responsibleUserId && !(input.responsibleName ?? '').trim()) errors.push('RESPONSIBLE_REQUIRED');
  if (input.acquisitionSource === 'PURCHASE_INVOICE' && !input.purchaseInvoiceId) errors.push('PURCHASE_INVOICE_REQUIRED');
  if (input.acquisitionSource === 'OTHER' && !input.counterAccountId) errors.push('COUNTER_ACCOUNT_REQUIRED');
  if (input.acquisitionSource === 'EXISTING') {
    const accumulated = input.accumulatedAtStart ? amountOf(input.accumulatedAtStart) : Decimal.zero();
    if (!accumulated || (value && residual && accumulated.cmp(value.sub(residual)) > 0)) errors.push('ACCUMULATED_INVALID');
    else if (!input.accumulatedAsOf) errors.push('ACCUMULATED_DATE_REQUIRED');
  }
  return errors;
}

export type DisposalInputError = 'DATE_INVALID' | 'REASON_INVALID' | 'PRICE_INVALID' | 'COUNTER_ACCOUNT_REQUIRED' | 'DATE_BEFORE_ACQUISITION';

export interface DisposalInput {
  kind: DisposalKind;
  date: string;
  reason: string;
  /** Net of VAT; a sale needs it. */
  price?: string | null;
  counterAccountId?: string | null;
  acquisitionDate: string;
  /** `EXISTING` assets: the day their opening accumulated depreciation covers. */
  accumulatedAsOf?: string | null;
}

export function validateDisposal(input: DisposalInput): DisposalInputError[] {
  const errors: DisposalInputError[] = [];
  if (input.date < input.acquisitionDate || (input.accumulatedAsOf && input.date < input.accumulatedAsOf)) errors.push('DATE_BEFORE_ACQUISITION');
  const reason = input.reason.trim();
  if (reason.length < ASSET_REASON_MIN || reason.length > ASSET_REASON_MAX) errors.push('REASON_INVALID');
  if (input.kind === 'SALE') {
    const price = amountOf(input.price);
    if (!price) errors.push('PRICE_INVALID');
    if (!input.counterAccountId) errors.push('COUNTER_ACCOUNT_REQUIRED');
  }
  return errors;
}

// ── Entries ──

function put(out: EntryLineDraft[], missing: Set<string>, resolve: RoleResolver, side: 'debit' | 'credit', target: { accountId: string } | { role: string }, amount: Decimal, extra: Partial<EntryLineDraft> = {}): void {
  if (amount.isZero() || amount.isNegative()) return;
  const accountId = 'accountId' in target ? target.accountId : resolve(target.role);
  if (!accountId) {
    missing.add('role' in target ? target.role : '');
    return;
  }
  out.push({ accountId, debit: side === 'debit' ? amount.toString() : '0.00', credit: side === 'credit' ? amount.toString() : '0.00', ...extra });
}

const finish = (gloss: string, lines: EntryLineDraft[], missing: Set<string>): BuildResult => {
  if (missing.size > 0) return { ok: false, missingRoles: [...missing] };
  if (lines.length === 0) return { ok: false, missingRoles: [], problem: 'NOTHING_TO_POST' };
  return { ok: true, entry: { gloss, lines } };
};

export interface AcquisitionFacts {
  number: string;
  name: string;
  value: string;
  assetAccountId: string;
  costCenterId: string | null;
  /** `PURCHASE_INVOICE`: the role the invoice booked the cost to (`expenses.default`, `grni`, `imports.in-transit`). */
  invoiceRole: string | null;
  /** `OTHER`: the account the user picked. */
  counterAccountId: string | null;
}

/** Registering an asset: debit the asset account, credit what the cost was booked to until now (a reclassification) or the counter account. */
export function acquisitionEntry(facts: AcquisitionFacts, resolve: RoleResolver): BuildResult {
  const lines: EntryLineDraft[] = [];
  const missing = new Set<string>();
  const value = money(facts.value);
  put(lines, missing, resolve, 'debit', { accountId: facts.assetAccountId }, value, { costCenterId: facts.costCenterId });
  if (facts.counterAccountId) put(lines, missing, resolve, 'credit', { accountId: facts.counterAccountId }, value);
  else if (facts.invoiceRole) put(lines, missing, resolve, 'credit', { role: facts.invoiceRole }, value);
  else return { ok: false, missingRoles: [], problem: 'NOTHING_TO_POST' };
  return finish(`Alta de activo fijo ${facts.number} · ${facts.name}`, lines, missing);
}

export interface DepreciationEntryGroup {
  expenseAccountId: string | null;
  accumulatedAccountId: string;
  costCenterId: string | null;
  amount: string;
}

/** One entry per run, dated the last day of the month: per category and cost center, debit the expense and credit the accumulated depreciation. */
export function depreciationRunEntry(facts: { period: string; groups: readonly DepreciationEntryGroup[] }, resolve: RoleResolver): BuildResult {
  const lines: EntryLineDraft[] = [];
  const missing = new Set<string>();
  for (const group of facts.groups) {
    const amount = money(group.amount);
    put(lines, missing, resolve, 'debit', group.expenseAccountId ? { accountId: group.expenseAccountId } : { role: 'depreciation.expense' }, amount, { costCenterId: group.costCenterId });
    put(lines, missing, resolve, 'credit', { accountId: group.accumulatedAccountId }, amount);
  }
  return finish(`Depreciación de activos fijos ${facts.period}`, lines, missing);
}

export interface DisposalFacts {
  number: string;
  name: string;
  kind: DisposalKind;
  cost: string;
  accumulated: string;
  /** Net price of a sale; zero for a disposal. */
  price: string;
  assetAccountId: string;
  accumulatedAccountId: string | null;
  counterAccountId: string | null;
  costCenterId: string | null;
}

/** The result of a disposal: price + accumulated depreciation − cost; positive is a gain, negative a loss. */
export const disposalResult = (cost: string, accumulated: string, price: string): Decimal => money(price).add(money(accumulated)).sub(money(cost));

/**
 * Debit the accumulated depreciation and the counter account for the price, credit the cost of the asset; the difference goes to the gain
 * or the loss account (`assets.disposal-gain` / `assets.disposal-loss`).
 */
export function disposalEntry(facts: DisposalFacts, resolve: RoleResolver): BuildResult {
  const lines: EntryLineDraft[] = [];
  const missing = new Set<string>();
  const cost = money(facts.cost);
  const accumulated = money(facts.accumulated);
  const price = money(facts.price);
  if (facts.accumulatedAccountId) put(lines, missing, resolve, 'debit', { accountId: facts.accumulatedAccountId }, accumulated);
  else if (!accumulated.isZero()) return { ok: false, missingRoles: [], problem: 'PAYMENTS_MISMATCH' };
  if (facts.counterAccountId) put(lines, missing, resolve, 'debit', { accountId: facts.counterAccountId }, price);
  else if (!price.isZero()) return { ok: false, missingRoles: [], problem: 'PAYMENTS_MISMATCH' };
  put(lines, missing, resolve, 'credit', { accountId: facts.assetAccountId }, cost);
  const result = disposalResult(facts.cost, facts.accumulated, facts.price);
  if (result.isNegative()) put(lines, missing, resolve, 'debit', { role: ASSET_DISPOSAL_LOSS_ROLE }, result.neg(), { costCenterId: facts.costCenterId });
  else put(lines, missing, resolve, 'credit', { role: ASSET_DISPOSAL_GAIN_ROLE }, result, { costCenterId: facts.costCenterId });
  return finish(`${facts.kind === 'SALE' ? 'Venta' : 'Baja'} de activo fijo ${facts.number} · ${facts.name}`, lines, missing);
}

// ── Monthly close ──

/** What the close checklist reads about the depreciation of a month. */
export interface DepreciationCloseFacts {
  /** Assets that still have something to depreciate in the month. */
  depreciableAssets: number;
  /** A posted run exists for the month. */
  posted: boolean;
}
