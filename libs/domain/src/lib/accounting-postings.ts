/**
 * The automatic entries of the accounting epic (HU-CON-02): one pure builder per event of the matrix in `docs/accounting/design-notes.md`.
 * A builder takes the facts of the document and `resolveRole` (posting role → account id) and returns the lines of the entry, or the roles
 * that have no account yet. It never reads the database, so the worker unit-tests nothing but wiring. Money is `Decimal`, rounded half up to cents.
 */
import type { EntryLineDraft, PartyType } from './accounting-entries';
import { CASH_EXPENSE_ROLE_PREFIX, cashRegisterRole } from './accounting-mappings';
import { creditNoteVat, fiscalDebit, businessTransactionsTax } from './invoicing';
import { COST_SCALE, Decimal } from './money';

export type RoleResolver = (role: string) => string | null;

export interface BuiltEntry {
  gloss: string;
  lines: EntryLineDraft[];
}

export type BuildProblem = 'PAYMENTS_MISMATCH' | 'REFUND_MISMATCH' | 'NOTHING_TO_POST';

export type BuildResult = { ok: true; entry: BuiltEntry } | { ok: false; missingRoles: string[]; problem?: BuildProblem };

const zero = Decimal.zero();
const money = (value: string | Decimal): Decimal => (typeof value === 'string' ? Decimal.of(value) : value);

/** Collects the lines of an entry, resolving each role; a role with no account is remembered instead of failing at the first one. */
class Lines {
  readonly lines: EntryLineDraft[] = [];
  readonly missing = new Set<string>();

  constructor(private readonly resolve: RoleResolver) {}

  /** `roles` are tried in order (a specific role, then its fallback); the first one without an account is reported. */
  add(side: 'debit' | 'credit', roles: string | readonly string[], amount: Decimal, extra: Partial<EntryLineDraft> = {}): void {
    if (amount.isZero() || amount.isNegative()) return;
    const list = typeof roles === 'string' ? [roles] : roles;
    const accountId = list.map((role) => this.resolve(role)).find((id): id is string => id !== null);
    if (!accountId) {
      this.missing.add(list[0] as string);
      return;
    }
    this.lines.push({ accountId, debit: side === 'debit' ? amount.toString() : '0.00', credit: side === 'credit' ? amount.toString() : '0.00', ...extra });
  }

  result(gloss: string, problem?: BuildProblem): BuildResult {
    if (problem) return { ok: false, missingRoles: [...this.missing], problem };
    if (this.missing.size > 0) return { ok: false, missingRoles: [...this.missing] };
    if (this.lines.length === 0) return { ok: false, missingRoles: [], problem: 'NOTHING_TO_POST' };
    return { ok: true, entry: { gloss, lines: this.lines } };
  }
}

const party = (type: PartyType, id: string | null): Partial<EntryLineDraft> => (id ? { partyType: type, partyId: id } : {});
const costCenter = (id: string | null): Partial<EntryLineDraft> => (id ? { costCenterId: id } : {});
const bankTag = (id: string | null | undefined): Partial<EntryLineDraft> => (id ? { bankAccountId: id } : {});

/** Roles that hold the cash of a register: its own account, then the default cash account. */
export const cashRolesOf = (registerId: string | null): string[] => (registerId ? [cashRegisterRole(registerId), 'cash.default'] : ['cash.default']);

/** Σ |quantity| × unit cost of stock movements (scale 4 per piece, rounded to cents once). */
export function costOfMovements(movements: readonly { quantity: number; unitCost: string }[]): Decimal {
  let total = Decimal.zero(COST_SCALE);
  for (const movement of movements) total = total.add(Decimal.of(movement.unitCost, COST_SCALE).mul(Decimal.of(String(Math.abs(movement.quantity)), COST_SCALE), COST_SCALE));
  return total.round(2);
}

// ── Sales ──

export interface SaleFacts {
  number: string;
  total: string;
  /** IT rate in percent (`accounting.itRate`). */
  itRate: string;
  customerId: string | null;
  /** An order dispatch is booked to receivables whatever its payments say. */
  origin: 'POS' | 'ORDER';
  registerId: string | null;
  costCenterId: string | null;
  payments: readonly { method: 'CASH' | 'QR' | 'CARD' | 'TRANSFER' | 'CREDIT'; amount: string }[];
  /** The bank account that receives each POS method (`payment_accounts.pos_methods`); a method without one stays untagged. */
  posBankAccounts?: Readonly<Partial<Record<'QR' | 'CARD' | 'TRANSFER', string>>>;
  /** Σ quantity × unit cost of the sale's stock movements. */
  costOfSales: string;
}

const RECEIPT_ROLE = { QR: 'sales.receipts.qr', CARD: 'sales.receipts.card', TRANSFER: 'sales.receipts.transfer' } as const;

export function saleEntry(facts: SaleFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const total = money(facts.total);
  const vat = fiscalDebit(total);
  const customer = party('CUSTOMER', facts.customerId);

  if (facts.origin === 'ORDER') {
    out.add('debit', 'ar.customers', total, customer);
  } else {
    const paid = facts.payments.reduce((acc, payment) => acc.add(money(payment.amount)), zero);
    if (!paid.eq(total)) return out.result('', 'PAYMENTS_MISMATCH');
    for (const payment of facts.payments) {
      const amount = money(payment.amount);
      if (payment.method === 'CASH') out.add('debit', cashRolesOf(facts.registerId), amount);
      else if (payment.method === 'CREDIT') out.add('debit', 'ar.customers', amount, customer);
      else out.add('debit', RECEIPT_ROLE[payment.method], amount, bankTag(facts.posBankAccounts?.[payment.method]));
    }
  }
  out.add('credit', 'sales.revenue', total.sub(vat), costCenter(facts.costCenterId));
  out.add('credit', 'vat.debit', vat);

  const it = businessTransactionsTax(total, facts.itRate);
  out.add('debit', 'it.expense', it, costCenter(facts.costCenterId));
  out.add('credit', 'it.payable', it);

  const cost = money(facts.costOfSales);
  out.add('debit', 'cogs', cost, costCenter(facts.costCenterId));
  out.add('credit', 'inventory', cost);
  return out.result(`Venta ${facts.number}`);
}

/**
 * The mirror of a sale entry whose credit was already (partly) collected (HU-CON-03): the collected part is not given back from Cuentas por cobrar, it
 * becomes Saldo a favor of the customer. `mirrored` are the swapped lines of the sale entry; `converted` is what the collections applied to the sale.
 */
export function cancellationWithStoreCredit(gloss: string, mirrored: readonly EntryLineDraft[], converted: string, customerId: string | null, resolve: RoleResolver): BuildResult {
  const amount = money(converted);
  if (amount.isZero()) return { ok: true, entry: { gloss, lines: [...mirrored] } };
  if (!customerId) return { ok: false, missingRoles: [], problem: 'REFUND_MISMATCH' };
  const receivable = resolve('ar.customers');
  const storeCredit = resolve('customer.store-credit');
  if (!receivable || !storeCredit) return { ok: false, missingRoles: [!receivable ? 'ar.customers' : 'customer.store-credit'] };
  const lines = mirrored.map((line) => ({ ...line }));
  const target = lines.find((line) => line.accountId === receivable && line.partyId === customerId && money(line.credit).cmp(amount) >= 0);
  if (!target) return { ok: false, missingRoles: [], problem: 'REFUND_MISMATCH' };
  target.credit = money(target.credit).sub(amount).toString();
  const kept = lines.filter((line) => !(money(line.debit).isZero() && money(line.credit).isZero()));
  kept.push({ accountId: storeCredit, debit: '0.00', credit: amount.toString(), currency: 'BOB', partyType: 'CUSTOMER', partyId: customerId, gloss: null } as EntryLineDraft);
  return { ok: true, entry: { gloss, lines: kept } };
}

export interface SaleReturnFacts {
  number: string;
  saleNumber: string;
  total: string;
  /** VAT the credit note takes back; defaults to 13 % of the total. */
  vatAdjusted?: string;
  itRate: string;
  refundMethod: 'CASH' | 'STORE_CREDIT' | 'TRANSFER';
  /** The bank account that receives the POS transfers: the refund by transfer is tagged with it. */
  posBankAccounts?: Readonly<Partial<Record<'QR' | 'CARD' | 'TRANSFER', string>>>;
  paidOut: string;
  creditReduction: string;
  /** The part of `creditReduction` the customer had already paid by collections: it goes to Saldo a favor instead of lowering Cuentas por cobrar (HU-CON-03). */
  creditConverted?: string;
  customerId: string | null;
  registerId: string | null;
  costCenterId: string | null;
  /** Σ returned quantity × the unit cost of the original sale movement. */
  returnedCost: string;
}

export function saleReturnEntry(facts: SaleReturnFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const total = money(facts.total);
  const vat = facts.vatAdjusted ? money(facts.vatAdjusted) : creditNoteVat(total);
  const paidOut = money(facts.paidOut);
  const onCredit = money(facts.creditReduction);
  if (!paidOut.add(onCredit).eq(total)) return out.result('', 'REFUND_MISMATCH');
  const converted = money(facts.creditConverted ?? '0');
  if (converted.cmp(onCredit) > 0) return out.result('', 'REFUND_MISMATCH');
  const customer = party('CUSTOMER', facts.customerId);

  out.add('debit', 'sales.returns', total.sub(vat), costCenter(facts.costCenterId));
  out.add('debit', 'vat.debit', vat);
  if (facts.refundMethod === 'CASH') out.add('credit', cashRolesOf(facts.registerId), paidOut);
  else if (facts.refundMethod === 'TRANSFER') out.add('credit', 'sales.receipts.transfer', paidOut, bankTag(facts.posBankAccounts?.TRANSFER));
  else out.add('credit', 'customer.store-credit', paidOut, customer);
  out.add('credit', 'ar.customers', onCredit.sub(converted), customer);
  out.add('credit', 'customer.store-credit', converted, customer);

  const cost = money(facts.returnedCost);
  out.add('debit', 'inventory', cost);
  out.add('credit', 'cogs', cost, costCenter(facts.costCenterId));

  const it = businessTransactionsTax(total, facts.itRate);
  out.add('debit', 'it.payable', it);
  out.add('credit', 'it.expense', it, costCenter(facts.costCenterId));
  return out.result(`Devolución ${facts.number} · venta ${facts.saleNumber}`);
}

// ── Cash ──

export interface CashShiftDifferenceFacts {
  number: string;
  /** Counted − expected: negative is a shortage. */
  difference: string;
  registerId: string | null;
  costCenterId: string | null;
}

export function cashShiftDifferenceEntry(facts: CashShiftDifferenceFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const difference = money(facts.difference);
  if (difference.isNegative()) {
    out.add('debit', 'cash.shortage', difference.neg(), costCenter(facts.costCenterId));
    out.add('credit', cashRolesOf(facts.registerId), difference.neg());
  } else {
    out.add('debit', cashRolesOf(facts.registerId), difference);
    out.add('credit', 'cash.surplus', difference, costCenter(facts.costCenterId));
  }
  return out.result(`Diferencia de caja · turno ${facts.number}`);
}

export interface CashMovementFacts {
  type: 'INCOME' | 'EXPENSE';
  amount: string;
  /** Concept code (`FREIGHT`, `SUPPLIES`...): maps through the role `cash.expense:<concept>`. */
  concept: string | null;
  detail: string | null;
  shiftNumber: string;
  registerId: string | null;
  costCenterId: string | null;
}

export const cashExpenseRole = (concept: string): string => `${CASH_EXPENSE_ROLE_PREFIX}${concept}`;

export function cashMovementEntry(facts: CashMovementFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const amount = money(facts.amount);
  if (facts.type === 'EXPENSE') {
    out.add('debit', facts.concept ? [cashExpenseRole(facts.concept), 'expenses.default'] : 'expenses.default', amount, { ...costCenter(facts.costCenterId), gloss: facts.detail });
    out.add('credit', cashRolesOf(facts.registerId), amount);
  } else {
    out.add('debit', cashRolesOf(facts.registerId), amount);
    out.add('credit', 'income.other', amount, { ...costCenter(facts.costCenterId), gloss: facts.detail });
  }
  return out.result(`${facts.type === 'EXPENSE' ? 'Gasto' : 'Ingreso'} de caja · turno ${facts.shiftNumber}`);
}

// ── Purchasing ──

export interface GoodsReceiptFacts {
  number: string;
  total: string;
  currency: 'BOB' | 'USD';
  exchangeRate: string;
}

/** An amount of a purchase document in Bs: USD documents convert at their own rate. */
export function inBob(amount: string, currency: 'BOB' | 'USD', rate: string): Decimal {
  return currency === 'USD' ? money(amount).mul(Decimal.of(rate, 4), 2) : money(amount);
}

export function goodsReceiptEntry(facts: GoodsReceiptFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const total = inBob(facts.total, facts.currency, facts.exchangeRate);
  out.add('debit', 'inventory', total);
  out.add('credit', 'grni', total);
  return out.result(`Recepción ${facts.number}`);
}

export interface PurchaseInvoiceFacts {
  invoiceNumber: string;
  supplierId: string;
  /** Total and VAT credit in Bs. */
  totalBob: string;
  /** 0 when the invoice is observed or has no VAT credit. */
  vatCreditBob: string;
  /** Where the net amount goes: the receipt it clears, the imports in transit, or an expense. */
  destination: 'GRNI' | 'IN_TRANSIT' | 'EXPENSE';
}

const PURCHASE_ROLE = { GRNI: 'grni', IN_TRANSIT: 'imports.in-transit', EXPENSE: 'expenses.default' } as const;

export function purchaseInvoiceEntry(facts: PurchaseInvoiceFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const total = money(facts.totalBob);
  const vat = money(facts.vatCreditBob);
  out.add('debit', PURCHASE_ROLE[facts.destination], total.sub(vat));
  out.add('debit', 'vat.credit', vat);
  out.add('credit', 'ap.suppliers', total, party('SUPPLIER', facts.supplierId));
  return out.result(`Factura de compra ${facts.invoiceNumber}`);
}

export interface SupplierPaymentFacts {
  number: string;
  supplierId: string;
  currency: 'BOB' | 'USD';
  /** Bs per unit of the payment currency on the payment day (1 for Bs). */
  paymentRate: string;
  /** Roles of the paying account, in order: `bank:<id>`, then `bank.bob` / `bank.usd`. */
  bankRoles: readonly string[];
  /** The paying bank account, tagged on its line. */
  bankAccountId?: string | null;
  /** Amounts in the payment currency, with the rate their invoice was booked at. */
  allocations: readonly { amount: string; invoiceRate: string }[];
  /** Withholdings of the allocations to purchases without invoice (HU-CON-27): in Bs, `grossedUp` when the company assumes them. */
  withholdings?: readonly { iueAmount: string; itAmount: string; grossedUp: boolean }[];
}

export function supplierPaymentEntry(facts: SupplierPaymentFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  let payable = zero;
  let paid = zero;
  for (const allocation of facts.allocations) {
    const bookedAt = facts.currency === 'USD' ? money(allocation.amount).mul(Decimal.of(allocation.invoiceRate, 4), 2) : money(allocation.amount);
    payable = payable.add(bookedAt);
    paid = paid.add(money(allocation.amount));
  }
  const bankGross = facts.currency === 'USD' ? paid.mul(Decimal.of(facts.paymentRate, 4), 2) : paid;
  // a withholding is kept by the company for the tax office: the bank pays less, unless the company assumes it (then it is an expense on top)
  let withheld = zero;
  let assumed = zero;
  for (const withholding of facts.withholdings ?? []) {
    const amount = money(withholding.iueAmount).add(money(withholding.itAmount));
    withheld = withheld.add(amount);
    if (withholding.grossedUp) assumed = assumed.add(amount);
  }
  const bankBob = bankGross.sub(withheld.sub(assumed));
  out.add('debit', 'ap.suppliers', payable, party('SUPPLIER', facts.supplierId));
  out.add('debit', 'withholdings.assumed', assumed);
  out.add('credit', 'withholdings.payable', withheld);
  out.add('credit', facts.bankRoles, bankBob, { ...(facts.currency === 'USD' ? { currency: 'USD' as const, foreignAmount: paid.toString(), exchangeRate: facts.paymentRate } : { currency: 'BOB' as const }), ...bankTag(facts.bankAccountId) });
  const difference = payable.sub(bankGross);
  if (difference.isNegative()) out.add('debit', 'fx.loss', difference.neg());
  else out.add('credit', 'fx.gain', difference);
  return out.result(`Pago a proveedor ${facts.number}`);
}

export interface ImportFileFacts {
  number: string;
  fobBob: string;
  expensesBob: string;
}

export function importFileEntry(facts: ImportFileFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const total = money(facts.fobBob).add(money(facts.expensesBob));
  out.add('debit', 'inventory', total);
  out.add('credit', 'imports.in-transit', total);
  return out.result(`Expediente de importación ${facts.number}`);
}

// ── Receivables (HU-CON-03, 15) ──

export interface CollectionFacts {
  number: string;
  customerId: string;
  /** The register whose shift took the cash; null: "Caja general" (`cash.default`). */
  registerId: string | null;
  tenders: readonly {
    method: 'CASH' | 'TRANSFER' | 'DEPOSIT' | 'CHEQUE' | 'QR' | 'STORE_CREDIT';
    amount: string;
    /** Roles of the receiving account, in order: `bank:<id>`, then `bank.bob`. Only bank methods have them. */
    bankRoles: readonly string[];
    /** The receiving bank account, tagged on its line. */
    bankAccountId?: string | null;
  }[];
  /** What the collection pays of what the customer owes: Σ of its allocations. */
  applied: string;
}

/** A collection: cash, bank or store credit come in, and the customer's receivable goes down by the same amount. */
export function collectionEntry(facts: CollectionFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const customer = party('CUSTOMER', facts.customerId);
  const tendered = facts.tenders.reduce((acc, tender) => acc.add(money(tender.amount)), zero);
  if (!tendered.eq(money(facts.applied))) return out.result('', 'PAYMENTS_MISMATCH');
  for (const tender of facts.tenders) {
    const amount = money(tender.amount);
    if (tender.method === 'CASH') out.add('debit', cashRolesOf(facts.registerId), amount);
    else if (tender.method === 'STORE_CREDIT') out.add('debit', 'customer.store-credit', amount, customer);
    else out.add('debit', tender.bankRoles, amount, bankTag(tender.bankAccountId));
  }
  out.add('credit', 'ar.customers', tendered, customer);
  return out.result(`Cobro ${facts.number}`);
}

export interface StoreCreditRefundFacts {
  number: string;
  customerId: string;
  amount: string;
  method: 'CASH' | 'TRANSFER' | 'QR';
  registerId: string | null;
  bankRoles: readonly string[];
  bankAccountId?: string | null;
}

/** The customer's store credit is given back as money: the liability goes down against cash or the bank. */
export function storeCreditRefundEntry(facts: StoreCreditRefundFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const amount = money(facts.amount);
  out.add('debit', 'customer.store-credit', amount, party('CUSTOMER', facts.customerId));
  out.add('credit', facts.method === 'CASH' ? cashRolesOf(facts.registerId) : facts.bankRoles, amount, facts.method === 'CASH' ? {} : bankTag(facts.bankAccountId));
  return out.result(`Devolución de saldo a favor ${facts.number}`);
}

/** True when a role holds money (cash register, bank account): the entry type of an automatic entry comes from these. */
export function isCashOrBankRole(role: string): boolean {
  return role === 'cash.default' || role === 'bank.bob' || role === 'bank.usd' || role.startsWith('cash.register:') || role.startsWith('bank:');
}

/** Why an event is waiting: the code the writer stores and the ERP translates. */
export const PENDING_REASON_CODES = [
  'MAPPING_MISSING',
  'ACCOUNT_INACTIVE',
  'PARTY_REQUIRED',
  'COST_CENTER_REQUIRED',
  'FISCAL_YEAR_NOT_FOUND',
  'ACCOUNTING_PERIOD_CLOSED',
  'UNIT_COST_MISSING',
  'SOURCE_NOT_FOUND',
  'ORIGINAL_ENTRY_MISSING',
  'PAYMENTS_MISMATCH',
  'REFUND_MISMATCH',
  /** The books have not started: the opening entry is not posted yet. Posting it retries these items. */
  'OPENING_NOT_POSTED',
] as const;
export type PendingReasonCode = (typeof PENDING_REASON_CODES)[number];

// ── Taxes (HU-CON-25, 26) ──

export interface VatSettlementFacts {
  period: string;
  fiscalDebit: string;
  /** The part of the available credit the debit uses. */
  creditUsed: string;
  toPay: string;
}

/** Settles the month's IVA: the debit is cleared against the credit and what is left becomes "IVA por pagar"; the credit not used stays carried in `vat.credit`. */
export function vatSettlementEntry(facts: VatSettlementFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  out.add('debit', 'vat.debit', money(facts.fiscalDebit));
  out.add('credit', 'vat.credit', money(facts.creditUsed));
  out.add('credit', 'vat.payable', money(facts.toPay));
  return out.result(`Liquidación del IVA ${facts.period}`);
}

export interface ItSettlementFacts {
  period: string;
  /** The IUE credit that offsets the IT. */
  iueCompensated: string;
}

/** Clears the part of the month's IT that the IUE paid for the year before covers; the rest of `it.payable` is what gets paid. */
export function itSettlementEntry(facts: ItSettlementFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const amount = money(facts.iueCompensated);
  out.add('debit', 'it.payable', amount);
  out.add('credit', 'iue.receivable', amount);
  return out.result(`Liquidación del IT ${facts.period}`);
}

export interface IueProvisionFacts {
  year: string;
  iue: string;
}

export function iueProvisionEntry(facts: IueProvisionFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const amount = money(facts.iue);
  out.add('debit', 'iue.expense', amount);
  out.add('credit', 'iue.payable', amount);
  return out.result(`Provisión del IUE ${facts.year}`);
}

export interface TaxPaymentFacts {
  /** Spanish name of the form, for the gloss. */
  label: string;
  period: string;
  /** Role of the liability that is paid (`vat.payable`, `it.payable`, `iue.payable`, `withholdings.payable`). */
  payableRole: string;
  amount: string;
  bankRoles: readonly string[];
  bankAccountId?: string | null;
  /** The IUE paid becomes a credit against the IT of the following year: debit `iue.receivable`, credit `iue.compensation`. */
  iueCredit?: boolean;
}

export function taxPaymentEntry(facts: TaxPaymentFacts, resolve: RoleResolver): BuildResult {
  const out = new Lines(resolve);
  const amount = money(facts.amount);
  out.add('debit', facts.payableRole, amount);
  out.add('credit', facts.bankRoles, amount, { currency: 'BOB', ...bankTag(facts.bankAccountId) });
  if (facts.iueCredit) {
    out.add('debit', 'iue.receivable', amount);
    out.add('credit', 'iue.compensation', amount);
  }
  return out.result(`Pago de ${facts.label} ${facts.period}`);
}
