/**
 * Minimal, explicit state machine. Each document (invoice, transfer, purchase order…)
 * declares its transitions; the service calls `next()` before changing the status
 * and records the change in the audit log.
 */
export type Transitions<S extends string, E extends string> = Record<S, Partial<Record<E, S>>>;

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly event: string,
  ) {
    super(`Transition not allowed: "${event}" from "${from}"`);
    this.name = 'InvalidTransitionError';
  }
}

export function createMachine<S extends string, E extends string>(transitions: Transitions<S, E>) {
  return {
    next(from: S, event: E): S {
      const to = transitions[from]?.[event];
      if (!to) throw new InvalidTransitionError(from, event);
      return to;
    },
    can(from: S, event: E): boolean {
      return !!transitions[from]?.[event];
    },
    events(from: S): E[] {
      return Object.keys(transitions[from] ?? {}) as E[];
    },
  };
}

// ── Product catalog status (HU-INV-09) ──
export type ProductLifecycleStatus = 'DRAFT' | 'ACTIVE' | 'INACTIVE';
export type ProductStatusEvent = 'activate' | 'deactivate' | 'reactivate';

/**
 * A draft becomes ACTIVE when it is finished, and can only be deleted, never deactivated. A finished product goes back
 * and forth between ACTIVE and INACTIVE; nothing returns to DRAFT.
 */
export const productStatusMachine = createMachine<ProductLifecycleStatus, ProductStatusEvent>({
  DRAFT: { activate: 'ACTIVE' },
  ACTIVE: { deactivate: 'INACTIVE' },
  INACTIVE: { reactivate: 'ACTIVE' },
});

// ── Transfers between branches (inventario-transferencias-flujo.md) ──
export type TransferStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'IN_TRANSIT'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'REJECTED'
  | 'CANCELLED';
export type TransferEvent =
  | 'send'
  | 'requestApproval'
  | 'approve'
  | 'reject'
  | 'dispatch'
  | 'receivePartial'
  | 'receiveAll'
  | 'close'
  | 'cancel';

export const transferMachine = createMachine<TransferStatus, TransferEvent>({
  DRAFT: { send: 'IN_TRANSIT', requestApproval: 'PENDING_APPROVAL', cancel: 'CANCELLED' },
  PENDING_APPROVAL: { approve: 'APPROVED', reject: 'REJECTED' },
  APPROVED: { dispatch: 'IN_TRANSIT', cancel: 'CANCELLED' },
  // cancelling a sent transfer gives the pieces back to the origin; once some arrived (PARTIALLY_RECEIVED) it is closed instead
  IN_TRANSIT: { receivePartial: 'PARTIALLY_RECEIVED', receiveAll: 'RECEIVED', close: 'RECEIVED', cancel: 'CANCELLED' },
  PARTIALLY_RECEIVED: { receivePartial: 'PARTIALLY_RECEIVED', receiveAll: 'RECEIVED', close: 'RECEIVED' },
  RECEIVED: {},
  REJECTED: {},
  CANCELLED: {},
});

// ── Stock adjustment document (HU-INV-21 creates it; HU-INV-23 approves it) ──
export type StockAdjustmentStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type StockAdjustmentEvent = 'approve' | 'reject';

/** Only used to create documents for now: HU-INV-23 drives the transitions. */
export const stockAdjustmentMachine = createMachine<StockAdjustmentStatus, StockAdjustmentEvent>({
  PENDING_APPROVAL: { approve: 'APPROVED', reject: 'REJECTED' },
  APPROVED: {},
  REJECTED: {},
});

// ── SIAT invoice (invoicing close plan) ──
export type InvoiceStatus =
  | 'PENDING'
  | 'SENDING'
  | 'VALID'
  | 'REJECTED'
  | 'CANCELLATION_PENDING'
  | 'CANCELLED';
export type InvoiceEvent =
  | 'send'
  | 'accept'
  | 'reject'
  | 'unavailable'
  | 'fix'
  | 'void'
  | 'requestCancellation'
  | 'approveCancellation'
  | 'rejectCancellation';

/**
 * There is no contingency (client rule, HU-FAC-01…10): when the SIAT does not answer, the invoice goes back to `PENDING` ("No facturada
 * en SIAT") and a person issues it again when the SIAT is back.
 */
export const invoiceMachine = createMachine<InvoiceStatus, InvoiceEvent>({
  // `void`: a cancelled sale whose invoice never got a valid SIAT answer has nothing to cancel in the SIAT (HU-VEN-15)
  PENDING: { send: 'SENDING', void: 'CANCELLED' },
  SENDING: { accept: 'VALID', reject: 'REJECTED', unavailable: 'PENDING' },
  REJECTED: { fix: 'PENDING', void: 'CANCELLED' },
  VALID: { requestCancellation: 'CANCELLATION_PENDING' },
  CANCELLATION_PENDING: { approveCancellation: 'CANCELLED', rejectCancellation: 'VALID' },
  CANCELLED: {},
});

// ── Credit and debit note (HU-FAC-11, HU-FAC-12) ──
export type CreditNoteStatus = 'PENDING' | 'SENDING' | 'VALID' | 'REJECTED' | 'CANCELLED';
export type CreditNoteEvent = 'send' | 'accept' | 'reject' | 'unavailable' | 'fix' | 'void';

/**
 * A credit note is issued like an invoice and with the same no-contingency rule: an unavailable SIAT puts it back to `PENDING`
 * until a person issues it again. Once `VALID` it is final here (cancelling a note in the SIAT is not built).
 */
export const creditNoteMachine = createMachine<CreditNoteStatus, CreditNoteEvent>({
  PENDING: { send: 'SENDING', void: 'CANCELLED' },
  SENDING: { accept: 'VALID', reject: 'REJECTED', unavailable: 'PENDING' },
  REJECTED: { fix: 'PENDING', void: 'CANCELLED' },
  VALID: {},
  CANCELLED: {},
});

// ── VAT periods (HU-FAC-21) ──

/** A VAT period is open while it can change, closed when its books are final and filed once the tax was declared. A month without a record is `OPEN`. */
export type VatPeriodStatus = 'OPEN' | 'CLOSED' | 'FILED';
export type VatPeriodEvent = 'close' | 'file' | 'reopen' | 'unfile';

/** `OPEN → CLOSED → FILED`; a closed period can be reopened (with a reason, audited). A filed one is final, except that reopening its F-200 return (HU-CON-25) takes it back to `CLOSED`. */
export const vatPeriodMachine = createMachine<VatPeriodStatus, VatPeriodEvent>({
  OPEN: { close: 'CLOSED' },
  CLOSED: { file: 'FILED', reopen: 'OPEN' },
  FILED: { unfile: 'CLOSED' },
});

// ── Accounting (HU-CON, docs/accounting/design-notes.md) ──

export type AccountingPeriodStatus = 'OPEN' | 'CLOSED';
export type AccountingPeriodEvent = 'close' | 'reopen';

/** A month is open for postings until it is closed; reopening needs a reason and is audited (closing: HU-CON-06). */
export const accountingPeriodMachine = createMachine<AccountingPeriodStatus, AccountingPeriodEvent>({
  OPEN: { close: 'CLOSED' },
  CLOSED: { reopen: 'OPEN' },
});

export type FiscalYearStatus = 'OPEN' | 'CLOSED';
export type FiscalYearEvent = 'close' | 'reopen';

export const fiscalYearMachine = createMachine<FiscalYearStatus, FiscalYearEvent>({
  OPEN: { close: 'CLOSED' },
  CLOSED: { reopen: 'OPEN' },
});

export type JournalEntryStatus = 'DRAFT' | 'POSTED' | 'REVERSED' | 'VOID';
export type JournalEntryEvent = 'post' | 'void' | 'reverse';

/** A posted entry is immutable: it can only be reversed by another entry. A draft is posted or voided. */
export const journalEntryMachine = createMachine<JournalEntryStatus, JournalEntryEvent>({
  DRAFT: { post: 'POSTED', void: 'VOID' },
  POSTED: { reverse: 'REVERSED' },
  REVERSED: {},
  VOID: {},
});

// ── Sales and POS (HU-VEN-00, docs/sales/design-notes.md) ──

/** A shift is closed by the cashier and then reviewed: approved, or observed when the count needs a follow-up. */
export type CashShiftStatus = 'OPEN' | 'CLOSED' | 'APPROVED' | 'OBSERVED';
export type CashShiftEvent = 'close' | 'approve' | 'observe';

export const cashShiftMachine = createMachine<CashShiftStatus, CashShiftEvent>({
  OPEN: { close: 'CLOSED' },
  CLOSED: { approve: 'APPROVED', observe: 'OBSERVED' },
  APPROVED: {},
  OBSERVED: {},
});

/**
 * A manual cash movement (HU-VEN-22). Only an expense above `sales.cashExpenseApprovalLimit` is ever `PENDING`; the rest are
 * created `POSTED`. A pending one does not count in the expected cash until Management approves it; the requester can withdraw it.
 */
export type CashMovementStatus = 'PENDING' | 'POSTED' | 'REJECTED' | 'WITHDRAWN';
export type CashMovementEvent = 'approve' | 'reject' | 'withdraw';

export const cashMovementMachine = createMachine<CashMovementStatus, CashMovementEvent>({
  PENDING: { approve: 'POSTED', reject: 'REJECTED', withdraw: 'WITHDRAWN' },
  POSTED: {},
  REJECTED: {},
  WITHDRAWN: {},
});

/**
 * The server-side cart. Completing it creates the sale in the same transaction. A checkout can leave PAYING for OPEN
 * (the cashier goes back to the cart) and can be put on hold or abandoned before it is paid.
 */
export type PosCheckoutStatus = 'OPEN' | 'PAYING' | 'COMPLETED' | 'ON_HOLD' | 'ABANDONED';
export type PosCheckoutEvent = 'pay' | 'complete' | 'back' | 'hold' | 'resume' | 'abandon';

export const posCheckoutMachine = createMachine<PosCheckoutStatus, PosCheckoutEvent>({
  OPEN: { pay: 'PAYING', hold: 'ON_HOLD', abandon: 'ABANDONED' },
  PAYING: { complete: 'COMPLETED', back: 'OPEN' },
  ON_HOLD: { resume: 'OPEN', abandon: 'ABANDONED' },
  COMPLETED: {},
  ABANDONED: {},
});

/**
 * A payment attempt of a checkout (QR in HU-VEN-08, card in HU-VEN-10; a declined card is retried with a new attempt). PENDING waits for the outcome; the other three are final. A
 * confirmed payment is never cancelled here: giving the money back is a return (HU-VEN-21).
 */
export type PaymentStatus = 'PENDING' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED';
export type PaymentEvent = 'confirm' | 'decline' | 'cancel';

export const paymentMachine = createMachine<PaymentStatus, PaymentEvent>({
  PENDING: { confirm: 'CONFIRMED', decline: 'DECLINED', cancel: 'CANCELLED' },
  CONFIRMED: {},
  DECLINED: {},
  CANCELLED: {},
});

/**
 * A sale only exists once paid; a rejected or withdrawn cancellation request puts it back to COMPLETED (HU-VEN-14 asks and
 * withdraws, HU-VEN-15 decides).
 */
export type SaleStatus = 'COMPLETED' | 'CANCELLATION_PENDING' | 'CANCELLED';
export type SaleEvent = 'requestCancellation' | 'withdrawCancellation' | 'approveCancellation' | 'rejectCancellation';

export const saleMachine = createMachine<SaleStatus, SaleEvent>({
  COMPLETED: { requestCancellation: 'CANCELLATION_PENDING' },
  CANCELLATION_PENDING: { approveCancellation: 'CANCELLED', rejectCancellation: 'COMPLETED', withdrawCancellation: 'COMPLETED' },
  CANCELLED: {},
});

/** Generic approval inbox entry (cancellation, cash difference, return). The requester can withdraw it until it is decided. */
export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
export type ApprovalRequestEvent = 'approve' | 'reject' | 'withdraw';

export const approvalRequestMachine = createMachine<ApprovalRequestStatus, ApprovalRequestEvent>({
  PENDING: { approve: 'APPROVED', reject: 'REJECTED', withdraw: 'WITHDRAWN' },
  APPROVED: {},
  REJECTED: {},
  WITHDRAWN: {},
});

/** An expired quote can be renewed: it goes back to SENT with a new validity date. */
export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'EXPIRED' | 'REJECTED';
export type QuoteEvent = 'send' | 'accept' | 'expire' | 'reject' | 'renew';

export const quoteMachine = createMachine<QuoteStatus, QuoteEvent>({
  // a draft can be converted into an order before it is ever sent (HU-VEN-19)
  DRAFT: { send: 'SENT', accept: 'ACCEPTED' },
  SENT: { accept: 'ACCEPTED', expire: 'EXPIRED', reject: 'REJECTED' },
  // an expired quote can also be closed for good (HU-VEN-18)
  EXPIRED: { renew: 'SENT', reject: 'REJECTED' },
  ACCEPTED: {},
  REJECTED: {},
});

/** Cancelling an order that was partially dispatched releases only what is still reserved. */
export type SalesOrderStatus = 'OPEN' | 'PARTIALLY_DISPATCHED' | 'DISPATCHED' | 'CANCELLED';
export type SalesOrderEvent = 'dispatchPartial' | 'dispatchAll' | 'cancel';

export const salesOrderMachine = createMachine<SalesOrderStatus, SalesOrderEvent>({
  OPEN: { dispatchPartial: 'PARTIALLY_DISPATCHED', dispatchAll: 'DISPATCHED', cancel: 'CANCELLED' },
  PARTIALLY_DISPATCHED: { dispatchPartial: 'PARTIALLY_DISPATCHED', dispatchAll: 'DISPATCHED', cancel: 'CANCELLED' },
  DISPATCHED: {},
  CANCELLED: {},
});

/**
 * A return of a sale (HU-VEN-21). One under the approval limit is created `APPROVED` and does everything at once; one above
 * it waits as `PENDING_APPROVAL` until Management approves or rejects it.
 */
export type SaleReturnStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type SaleReturnEvent = 'approve' | 'reject';

export const saleReturnMachine = createMachine<SaleReturnStatus, SaleReturnEvent>({
  PENDING_APPROVAL: { approve: 'APPROVED', reject: 'REJECTED' },
  APPROVED: {},
  REJECTED: {},
});

// ── Purchasing (HU-COM, docs/purchasing/design-notes.md) ──

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SENT'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'INVOICED'
  | 'IN_IMPORT'
  | 'REJECTED'
  | 'CANCELLED';
export type PurchaseOrderEvent =
  | 'submit'
  | 'approve'
  | 'query'
  | 'reject'
  | 'send'
  | 'startImport'
  | 'receivePartial'
  | 'receiveAll'
  | 'closeImport'
  | 'cancelImport'
  | 'invoice'
  | 'cancel';

/**
 * A purchase order goes `DRAFT → PENDING_APPROVAL → APPROVED → SENT → … → RECEIVED → INVOICED`. Management can send it back to
 * the draft (`query`) or reject it; only a draft or an approved order can be cancelled (a sent one has a supplier waiting).
 * An order to a foreign supplier goes through `IN_IMPORT` after it is sent and is received when the import closes.
 * HU-COM-02 uses `submit`, `cancel` and (under the approval threshold) `approve`; the other events belong to later stories.
 */
export const purchaseOrderMachine = createMachine<PurchaseOrderStatus, PurchaseOrderEvent>({
  DRAFT: { submit: 'PENDING_APPROVAL', cancel: 'CANCELLED' },
  PENDING_APPROVAL: { approve: 'APPROVED', query: 'DRAFT', reject: 'REJECTED' },
  APPROVED: { send: 'SENT', cancel: 'CANCELLED' },
  SENT: { receivePartial: 'PARTIALLY_RECEIVED', receiveAll: 'RECEIVED', startImport: 'IN_IMPORT' },
  PARTIALLY_RECEIVED: { receivePartial: 'PARTIALLY_RECEIVED', receiveAll: 'RECEIVED' },
  // cancelling the file of an order nothing arrived for cancels the order too
  IN_IMPORT: { closeImport: 'RECEIVED', cancelImport: 'CANCELLED' },
  RECEIVED: { invoice: 'INVOICED' },
  INVOICED: {},
  REJECTED: {},
  CANCELLED: {},
});

/** A goods receipt (HU-COM-03, 14). */
export type GoodsReceiptMachineStatus = 'DRAFT' | 'PARTIAL' | 'CONFIRMED';
export type GoodsReceiptEvent = 'confirm' | 'confirmPartial';

/**
 * A receipt is confirmed in one shot, so it is only ever created from `DRAFT`: `confirm` when every pending piece arrived and
 * `confirmPartial` when some did not. Further pieces of a partial receipt arrive in a new receipt, not by editing this one.
 */
export const goodsReceiptMachine = createMachine<GoodsReceiptMachineStatus, GoodsReceiptEvent>({
  DRAFT: { confirm: 'CONFIRMED', confirmPartial: 'PARTIAL' },
  PARTIAL: {},
  CONFIRMED: {},
});

// ── Purchase invoice (HU-COM-05, 18, 19) ──

export type PurchaseInvoiceMachineStatus = 'DRAFT' | 'REGISTERED' | 'OBSERVED' | 'VOIDED';
export type PurchaseInvoiceEvent = 'register' | 'registerObserved' | 'fixNit' | 'void';

/**
 * A draft is registered, or registered observed when the NIT of the supplier is observed (CO-20); fixing the NIT makes an observed invoice
 * a registered one. Only a registered or observed invoice can be voided (not exposed yet).
 */
export const purchaseInvoiceMachine = createMachine<PurchaseInvoiceMachineStatus, PurchaseInvoiceEvent>({
  DRAFT: { register: 'REGISTERED', registerObserved: 'OBSERVED' },
  REGISTERED: { void: 'VOIDED' },
  OBSERVED: { fixNit: 'REGISTERED', void: 'VOIDED' },
  VOIDED: {},
});

// ── Supplier payment (HU-COM-06) ──

export type SupplierPaymentMachineStatus = 'SCHEDULED' | 'PAID' | 'CANCELLED';
export type SupplierPaymentEvent = 'pay' | 'cancel';

/**
 * A scheduled payment is paid or cancelled; a payment registered directly is created already `PAID` (it never was scheduled), so the
 * machine only drives what waits. Once paid it is final: giving the money back is another document.
 */
export const supplierPaymentMachine = createMachine<SupplierPaymentMachineStatus, SupplierPaymentEvent>({
  SCHEDULED: { pay: 'PAID', cancel: 'CANCELLED' },
  PAID: {},
  CANCELLED: {},
});

// ── Import file (HU-COM-15, 16, 17) ──

export type ImportFileMachineStatus = 'ORDERED' | 'SHIPPED' | 'IN_CUSTOMS' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
export type ImportFileEvent = 'ship' | 'arrive' | 'receive' | 'confirmCosts' | 'cancel';

/**
 * A file opens `ORDERED` when the order to a foreign supplier is sent, goes `SHIPPED` and `IN_CUSTOMS`, and becomes `RECEIVED` when the
 * receipts cover every line (it can be received from any open step: goods may arrive before anyone marks the shipping). Confirming the
 * costs closes it for good. A file can be cancelled only while it is open and nothing was received (the service checks the receipts).
 */
export const importFileMachine = createMachine<ImportFileMachineStatus, ImportFileEvent>({
  ORDERED: { ship: 'SHIPPED', receive: 'RECEIVED', cancel: 'CANCELLED' },
  SHIPPED: { arrive: 'IN_CUSTOMS', receive: 'RECEIVED', cancel: 'CANCELLED' },
  IN_CUSTOMS: { receive: 'RECEIVED', cancel: 'CANCELLED' },
  RECEIVED: { confirmCosts: 'CLOSED' },
  CLOSED: {},
  CANCELLED: {},
});

// ── Opportunity (HU-CRM-02, 09) ──

export type OpportunityMachineStage = 'PROSPECT' | 'QUOTED' | 'NEGOTIATION' | 'WON' | 'LOST';
export type OpportunityEvent =
  | 'toProspect'
  | 'toQuoted'
  | 'toNegotiation'
  | 'win'
  | 'lose'
  | 'reopenProspect'
  | 'reopenQuoted'
  | 'reopenNegotiation';

/**
 * Open stages move freely (also backwards) and any open stage can be won or lost. A won or lost opportunity can only be reopened, back to
 * an open stage: the service picks the one it had before closing (`lastOpenStage`, see `reopenEvent` in `crm.ts`).
 */
export const opportunityMachine = createMachine<OpportunityMachineStage, OpportunityEvent>({
  PROSPECT: { toQuoted: 'QUOTED', toNegotiation: 'NEGOTIATION', win: 'WON', lose: 'LOST' },
  QUOTED: { toProspect: 'PROSPECT', toNegotiation: 'NEGOTIATION', win: 'WON', lose: 'LOST' },
  NEGOTIATION: { toProspect: 'PROSPECT', toQuoted: 'QUOTED', win: 'WON', lose: 'LOST' },
  WON: { reopenProspect: 'PROSPECT', reopenQuoted: 'QUOTED', reopenNegotiation: 'NEGOTIATION' },
  LOST: { reopenProspect: 'PROSPECT', reopenQuoted: 'QUOTED', reopenNegotiation: 'NEGOTIATION' },
});

// ── Receivables (HU-CON-03, 15) ──

export type CollectionMachineStatus = 'REGISTERED' | 'CANCELLED';
export type CollectionEvent = 'cancel';

/** A collection is registered already complete and can only be cancelled (with a reason); the worker then posts the reversal of its entry. */
export const collectionMachine = createMachine<CollectionMachineStatus, CollectionEvent>({
  REGISTERED: { cancel: 'CANCELLED' },
  CANCELLED: {},
});

export type StoreCreditRefundMachineStatus = 'REFUNDED' | 'CANCELLED';
export type StoreCreditRefundEvent = 'cancel';

export const storeCreditRefundMachine = createMachine<StoreCreditRefundMachineStatus, StoreCreditRefundEvent>({
  REFUNDED: { cancel: 'CANCELLED' },
  CANCELLED: {},
});

// ── Banks (HU-CON-16, 04) ──

export type BankMovementMachineStatus = 'REGISTERED' | 'CANCELLED';
export type BankMovementEvent = 'cancel';

/** A bank movement is registered complete and can only be cancelled (with a reason); the worker then posts the mirror of its entry. */
export const bankMovementMachine = createMachine<BankMovementMachineStatus, BankMovementEvent>({
  REGISTERED: { cancel: 'CANCELLED' },
  CANCELLED: {},
});

export type FixedAssetMachineStatus = 'ACTIVE' | 'FULLY_DEPRECIATED' | 'DISPOSED' | 'SOLD';
export type FixedAssetEvent = 'fullyDepreciate' | 'reactivate' | 'dispose' | 'sell';

/** An asset depreciates until its base is used up; it leaves the books by disposal or sale from either live state. Cancelling the run that finished it brings it back. */
export const fixedAssetMachine = createMachine<FixedAssetMachineStatus, FixedAssetEvent>({
  ACTIVE: { fullyDepreciate: 'FULLY_DEPRECIATED', dispose: 'DISPOSED', sell: 'SOLD' },
  FULLY_DEPRECIATED: { reactivate: 'ACTIVE', dispose: 'DISPOSED', sell: 'SOLD' },
  DISPOSED: {},
  SOLD: {},
});

export type DepreciationRunMachineStatus = 'POSTED' | 'CANCELLED';
export type DepreciationRunEvent = 'cancel';

/** A depreciation run is posted complete and can only be cancelled (the latest one, with a reason); the worker then posts the mirror of its entry. */
export const depreciationRunMachine = createMachine<DepreciationRunMachineStatus, DepreciationRunEvent>({
  POSTED: { cancel: 'CANCELLED' },
  CANCELLED: {},
});

export type TaxReturnMachineStatus = 'DRAFT' | 'FILED' | 'PAID';
export type TaxReturnEvent = 'file' | 'pay' | 'reopen';

/** A tax return is prepared as a draft, filed (its settlement entry is posted) and paid; a filed one can be reopened with a reason, a paid one is final. */
export const taxReturnMachine = createMachine<TaxReturnMachineStatus, TaxReturnEvent>({
  DRAFT: { file: 'FILED' },
  FILED: { pay: 'PAID', reopen: 'DRAFT' },
  PAID: {},
});

export type BankReconciliationStatus = 'OPEN' | 'CLOSED';
export type BankReconciliationEvent = 'close' | 'reopen';

/** A reconciliation (one per bank account and month) closes when the statement and the books agree; reopening needs a reason. */
export const bankReconciliationMachine = createMachine<BankReconciliationStatus, BankReconciliationEvent>({
  OPEN: { close: 'CLOSED' },
  CLOSED: { reopen: 'OPEN' },
});

// ── Payment of a web order (HU-WEB-10, HU-WEB-20, HU-TIE-01) ──

/** The payment of an online order. The order itself (`salesOrderMachine`) is only about dispatch. */
export type WebPaymentStatus = 'AWAITING_PROOF' | 'IN_REVIEW' | 'REJECTED' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED';
export type WebPaymentEvent = 'submit' | 'confirm' | 'reject' | 'expire' | 'cancel';

/**
 * The buyer uploads a receipt (`submit`, again to replace it); Sales confirms or rejects it. A rejected payment can be retried.
 * Only an order nobody is reviewing expires. A confirmed payment can only be cancelled with its order (the money is returned by hand).
 */
export const webPaymentMachine = createMachine<WebPaymentStatus, WebPaymentEvent>({
  AWAITING_PROOF: { submit: 'IN_REVIEW', expire: 'EXPIRED', cancel: 'CANCELLED' },
  IN_REVIEW: { submit: 'IN_REVIEW', confirm: 'CONFIRMED', reject: 'REJECTED', cancel: 'CANCELLED' },
  REJECTED: { submit: 'IN_REVIEW', expire: 'EXPIRED', cancel: 'CANCELLED' },
  CONFIRMED: { cancel: 'CANCELLED' },
  EXPIRED: {},
  CANCELLED: {},
});
