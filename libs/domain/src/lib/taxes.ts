/**
 * Taxes (HU-CON-24 to 28): the tax calendar by the last digit of the NIT, the figures of the IVA (F-200), IT (F-400) and IUE (F-500) returns,
 * the withholdings of purchases without invoice and the banking control. Pure rules, money is `Decimal`; the API reads the records and the
 * worker books the entries (builders in `accounting-postings.ts`). Rates and holidays are settings: nothing legal is hard-coded here except
 * the due-date rule of the SIN.
 */
import { Decimal } from './money';

const money = (value: string | Decimal): Decimal => (typeof value === 'string' ? Decimal.of(value) : value);
const zero = Decimal.zero();

// ── Vocabulary ──

export const TAX_FORMS = ['F200', 'F400', 'F570', 'F410', 'F608', 'F500'] as const;
export type TaxForm = (typeof TAX_FORMS)[number];

/** Spanish names (UI content). */
export const TAX_FORM_LABELS: Record<TaxForm, string> = {
  F200: 'IVA (F-200)',
  F400: 'IT (F-400)',
  F570: 'Retenciones IUE (F-570)',
  F410: 'Retenciones IT (F-410)',
  F608: 'RC-IVA agente de retención (F-608)',
  F500: 'IUE (F-500)',
};

export const MONTHLY_TAX_FORMS: readonly TaxForm[] = ['F200', 'F400', 'F570', 'F410', 'F608'];
export const isMonthlyTaxForm = (form: TaxForm): boolean => form !== 'F500';
export const isTaxForm = (value: unknown): value is TaxForm => typeof value === 'string' && (TAX_FORMS as readonly string[]).includes(value);

/** `YYYY-MM` for a monthly form, `YYYY` for the yearly one. */
export function isTaxPeriodOf(form: TaxForm, period: string): boolean {
  if (form === 'F500') return /^\d{4}$/.test(period);
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

export const TAX_RETURN_STATUSES = ['DRAFT', 'FILED', 'PAID'] as const;
export type TaxReturnStatus = (typeof TAX_RETURN_STATUSES)[number];
export const TAX_RETURN_STATUS_LABELS: Record<TaxReturnStatus, string> = { DRAFT: 'Pendiente', FILED: 'Presentado', PAID: 'Pagado' };

/** The posting role of the liability that each form settles; paying it debits this role. */
export const TAX_PAYABLE_ROLE: Record<TaxForm, string | null> = {
  F200: 'vat.payable',
  F400: 'it.payable',
  F500: 'iue.payable',
  F570: 'withholdings.payable',
  F410: 'withholdings.payable',
  // no payroll yet: the form is only tracked (status and amount), nothing is booked
  F608: null,
};

/** Accounts the taxes module added to the standard chart (HU-CON-25, 27), for a company that already had its chart. */
export const TAX_ACCOUNT_CODES = { vatPayable: '2.1.2.06', withholdingsAssumed: '5.2.4.03' } as const;

export const TAX_ORDER_NUMBER_MAX = 40;
export const TAX_REOPEN_REASON_MIN = 10;
export const TAX_REOPEN_REASON_MAX = 500;
export const TAX_ADJUSTMENT_MAX = 30;
export const TAX_ADJUSTMENT_DESCRIPTION_MAX = 120;

// ── Dates ──

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isTaxDay = (value: string): boolean => {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export function addTaxDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is before). */
export const taxDaysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The last digit of a NIT (`1023456017` → 7); null when it has no digits. */
export function nitLastDigit(nit: string): number | null {
  const digits = nit.replace(/\D/g, '');
  return digits === '' ? null : Number(digits.charAt(digits.length - 1));
}

/** The holiday setting is a text of days separated by commas, spaces or semicolons; anything that is not a real day is dropped. */
export function parseTaxHolidays(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter((item) => isTaxDay(item)))].sort();
}

/** What a person typed for the holidays is acceptable when every item is a real day. */
export const isTaxHolidayText = (text: string): boolean => text.split(/[\s,;]+/).filter((item) => item !== '').every((item) => isTaxDay(item));

/** The day itself when it is a business day, otherwise the next one: weekends and the listed holidays roll forward. */
export function nextBusinessDay(day: string, holidays: readonly string[]): string {
  let current = day;
  for (let guard = 0; guard < 400; guard += 1) {
    const weekday = new Date(`${current}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !holidays.includes(current)) return current;
    current = addTaxDays(current, 1);
  }
  return current;
}

/**
 * The due date of an obligation. A monthly one falls in the following month on day 13 + the last digit of the NIT (DS 25619: 0 → 13 … 9 → 22);
 * the yearly IUE 120 days after the end of the fiscal year (`fiscalYearEnd`, `YYYY-MM-DD`). Weekends and holidays roll to the next business day.
 */
export function taxDueDate(form: TaxForm, period: string, nit: string, holidays: readonly string[], fiscalYearEnd?: string): string | null {
  if (!isTaxPeriodOf(form, period)) return null;
  if (form === 'F500') return fiscalYearEnd && isTaxDay(fiscalYearEnd) ? nextBusinessDay(addTaxDays(fiscalYearEnd, 120), holidays) : null;
  const digit = nitLastDigit(nit);
  if (digit === null) return null;
  const [year, month] = period.split('-').map(Number) as [number, number];
  const dueYear = month === 12 ? year + 1 : year;
  const dueMonth = month === 12 ? 1 : month + 1;
  return nextBusinessDay(`${dueYear}-${String(dueMonth).padStart(2, '0')}-${String(13 + digit).padStart(2, '0')}`, holidays);
}

export type TaxDueState = 'PAID' | 'FILED' | 'OVERDUE' | 'DUE_SOON' | 'PENDING';

/** The pill of the calendar: paid, filed, overdue, due within `soonDays`, or pending further away. `days` counts to the due date (negative when late). */
export function taxDueState(status: TaxReturnStatus, dueDate: string, today: string, soonDays: number): { state: TaxDueState; days: number } {
  const days = taxDaysBetween(today, dueDate);
  if (status === 'PAID') return { state: 'PAID', days };
  if (status === 'FILED') return { state: 'FILED', days };
  if (days < 0) return { state: 'OVERDUE', days };
  return { state: days <= soonDays ? 'DUE_SOON' : 'PENDING', days };
}

// ── F-200 · IVA ──

export interface F200Input {
  /** Net invoiced VAT of the month (the closed VAT period snapshot). */
  fiscalDebit: string;
  /** VAT credit of the month's purchases (the snapshot). */
  vatCredit: string;
  /** Credit carried from the previous month. */
  carriedIn: string;
}

export interface F200Figures {
  fiscalDebit: string;
  vatCredit: string;
  carriedIn: string;
  /** Crédito + saldo a favor del mes anterior. */
  creditAvailable: string;
  /** The part of the available credit the debit uses. */
  creditUsed: string;
  toPay: string;
  carryForward: string;
}

const nonNegative = (value: Decimal): Decimal => (value.isNegative() ? zero : value);
const minOf = (a: Decimal, b: Decimal): Decimal => (a.cmp(b) <= 0 ? a : b);

/** Impuesto a pagar = max(0, débito − crédito − saldo); saldo que se arrastra = max(0, crédito + saldo − débito). The UFV update of the carried credit is not applied. */
export function f200Figures(input: F200Input): F200Figures {
  const debit = money(input.fiscalDebit);
  const credit = money(input.vatCredit);
  const carried = money(input.carriedIn);
  const available = credit.add(carried);
  return {
    fiscalDebit: debit.toString(),
    vatCredit: credit.toString(),
    carriedIn: carried.toString(),
    creditAvailable: available.toString(),
    creditUsed: minOf(debit, available).toString(),
    toPay: nonNegative(debit.sub(available)).toString(),
    carryForward: nonNegative(available.sub(debit)).toString(),
  };
}

// ── F-400 · IT ──

export interface F400Input {
  /** Gross income of the month: the invoiced sales less credit notes. */
  grossIncome: string;
  /** IT rate in percent (`accounting.itRate`). */
  itRatePercent: string;
  /** What `iue.receivable` holds at the end of the month. */
  iueAvailable: string;
}

export interface F400Figures {
  grossIncome: string;
  itRatePercent: string;
  itDue: string;
  iueAvailable: string;
  iueCompensated: string;
  toPay: string;
}

/** IT = base × rate; the IUE paid for the year before offsets it up to what is left of it (Ley 843 Art. 77). */
export function f400Figures(input: F400Input): F400Figures {
  const base = nonNegative(money(input.grossIncome));
  const itDue = base.percent(input.itRatePercent);
  const available = nonNegative(money(input.iueAvailable));
  const compensated = minOf(itDue, available);
  return {
    grossIncome: base.toString(),
    itRatePercent: input.itRatePercent,
    itDue: itDue.toString(),
    iueAvailable: available.toString(),
    iueCompensated: compensated.toString(),
    toPay: itDue.sub(compensated).toString(),
  };
}

// ── F-500 · IUE ──

export interface IueAdjustment {
  description: string;
  /** Signed: an expense that is not deductible adds, an exempt income subtracts. */
  amount: string;
}

export interface IueFigures {
  resultBeforeTax: string;
  adjustmentsTotal: string;
  taxableResult: string;
  ratePercent: string;
  iue: string;
}

/** Utilidad imponible = max(0, resultado + ajustes); IUE = utilidad imponible × alícuota. */
export function iueFigures(resultBeforeTax: string, adjustments: readonly IueAdjustment[], ratePercent: string): IueFigures {
  const result = money(resultBeforeTax);
  const total = adjustments.reduce((acc, adjustment) => acc.add(money(adjustment.amount)), zero);
  const taxable = nonNegative(result.add(total));
  return { resultBeforeTax: result.toString(), adjustmentsTotal: total.toString(), taxableResult: taxable.toString(), ratePercent, iue: taxable.percent(ratePercent).toString() };
}

export type IueAdjustmentError = 'DESCRIPTION_REQUIRED' | 'DESCRIPTION_TOO_LONG' | 'AMOUNT_INVALID' | 'TOO_MANY';

export function validateIueAdjustments(adjustments: readonly { description: string; amount: string }[]): IueAdjustmentError[] {
  const errors = new Set<IueAdjustmentError>();
  if (adjustments.length > TAX_ADJUSTMENT_MAX) errors.add('TOO_MANY');
  for (const adjustment of adjustments) {
    const description = adjustment.description.trim();
    if (description === '') errors.add('DESCRIPTION_REQUIRED');
    else if (description.length > TAX_ADJUSTMENT_DESCRIPTION_MAX) errors.add('DESCRIPTION_TOO_LONG');
    if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(adjustment.amount.trim())) errors.add('AMOUNT_INVALID');
  }
  return [...errors];
}

// ── Withholdings · purchases without invoice (HU-CON-27) ──

export const WITHHOLDING_KINDS = ['GOODS', 'SERVICES'] as const;
export type WithholdingKind = (typeof WITHHOLDING_KINDS)[number];
export const WITHHOLDING_KIND_LABELS: Record<WithholdingKind, string> = { GOODS: 'Bienes', SERVICES: 'Servicios' };

export const PURCHASE_DOCUMENT_KINDS = ['INVOICE', 'NO_INVOICE'] as const;
export type PurchaseDocumentKind = (typeof PURCHASE_DOCUMENT_KINDS)[number];
export const PURCHASE_DOCUMENT_KIND_LABELS: Record<PurchaseDocumentKind, string> = { INVOICE: 'Factura', NO_INVOICE: 'Sin factura (recibo)' };

/** The gap-free series of withholding vouchers, per company: `RT-0001`. */
export const WITHHOLDING_SERIES = { key: 'WITHHOLDING', prefix: 'RT-', digits: 4 } as const;
export const formatWithholdingNumber = (sequence: number): string => `${WITHHOLDING_SERIES.prefix}${String(sequence).padStart(WITHHOLDING_SERIES.digits, '0')}`;

/** Percentages of IUE and IT per kind of purchase; settings, to confirm with the accountant. */
export type WithholdingRates = Record<WithholdingKind, { iue: string; it: string }>;

export interface WithholdingResult {
  /** What the purchase is worth for the tax: the amount, or the amount grossed up when the company assumes the withholding. */
  base: string;
  iueAmount: string;
  itAmount: string;
  total: string;
  /** What the bank pays: the amount less the withholding, or the full amount when the company assumes it. */
  netToSupplier: string;
  grossedUp: boolean;
}

/**
 * The withholding of an amount paid to a supplier without invoice. Normally it is taken out of the amount. With "asumir retención" the supplier
 * receives the whole amount and the base is amount / (1 − rate), so the withholding on top of it is paid by the company.
 */
export function withholdingFor(amount: string, kind: WithholdingKind, rates: WithholdingRates, grossUp: boolean): WithholdingResult {
  const paid = money(amount);
  const { iue, it } = rates[kind];
  const rate = Decimal.of(iue, 4).add(Decimal.of(it, 4));
  const base = grossUp ? paid.div(Decimal.of('1', 4).sub(rate.div(100, 4)), 2) : paid;
  const iueAmount = base.percent(iue);
  // grossed up: the total is what the base adds over the amount, so IUE + IT never drift from it by a cent
  const total = grossUp ? base.sub(paid) : iueAmount.add(base.percent(it));
  // the IUE is rounded on its own: never let it take more than the total, so the IT stays a valid, non-negative amount
  const iueShare = iueAmount.cmp(total) > 0 ? total : iueAmount;
  const itAmount = total.sub(iueShare);
  return { base: base.toString(), iueAmount: iueShare.toString(), itAmount: itAmount.toString(), total: total.toString(), netToSupplier: grossUp ? paid.toString() : paid.sub(total).toString(), grossedUp: grossUp };
}

// ── Banking control · Bancarización (HU-CON-28) ──

export interface BankingPurchase {
  id: string;
  total: string;
  /** VAT credit of the invoice, in Bs. */
  vatCredit: string;
  /** What was paid through the bank (transfer or cheque), in the currency and rate of the invoice. */
  bankPaid: string;
}

export interface BankingRisk {
  id: string;
  total: string;
  vatCredit: string;
  bankPaid: string;
  /** What was not paid through the bank. */
  unbanked: string;
}

/** The invoices at or above the threshold that were not paid completely through the bank: their VAT credit is at risk. */
export function bankingRisk(purchases: readonly BankingPurchase[], threshold: string): BankingRisk[] {
  const limit = money(threshold);
  return purchases.flatMap((purchase) => {
    const total = money(purchase.total);
    if (total.cmp(limit) < 0) return [];
    const paid = money(purchase.bankPaid);
    if (paid.cmp(total) >= 0) return [];
    return [{ id: purchase.id, total: total.toString(), vatCredit: money(purchase.vatCredit).toString(), bankPaid: paid.toString(), unbanked: total.sub(paid).toString() }];
  });
}

/** A cash payment at or above the threshold (a POS cash expense, a purchase invoice) deserves the banking warning. */
export const exceedsBankingThreshold = (amount: string, threshold: string): boolean => money(amount).cmp(money(threshold)) >= 0;
