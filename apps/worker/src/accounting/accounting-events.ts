import type { BuildResult, PendingReasonCode } from '@rodasoft/domain';
import type { RoleResolver } from '@rodasoft/domain';

/** The document an event books, and the key that makes the booking happen once (`company, source type, source id, source event`). */
export interface SourceSpec {
  sourceType: 'SALE' | 'SALE_RETURN' | 'CASH_SHIFT' | 'CASH_MOVEMENT' | 'GOODS_RECEIPT' | 'PURCHASE_INVOICE' | 'SUPPLIER_PAYMENT' | 'IMPORT_FILE' | 'COLLECTION' | 'STORE_CREDIT_REFUND' | 'BANK_MOVEMENT' | 'FIXED_ASSET' | 'DEPRECIATION_RUN' | 'TAX_RETURN';
  sourceId: string;
  /** Events that book the same thing (a shift closed, then reviewed) share the key, so the second one finds the entry already there. */
  sourceEvent: string;
}

type Payload = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Maps an outbox event to its source; null when accounting has nothing to book for it. */
export function sourceOf(event: string, payload: Payload): SourceSpec | null {
  const pick = (sourceType: SourceSpec['sourceType'], field: string, sourceEvent: string): SourceSpec | null => {
    const sourceId = text(payload[field]);
    return sourceId ? { sourceType, sourceId, sourceEvent } : null;
  };
  switch (event) {
    case 'sale.completed':
      return pick('SALE', 'saleId', 'sale.completed');
    case 'sales.return.completed':
      return pick('SALE_RETURN', 'returnId', 'sales.return.completed');
    case 'sales.cancellation.approved':
      return pick('SALE', 'saleId', 'sales.cancellation.approved');
    case 'sales.cash-shift.closed':
    case 'sales.cash-shift.reviewed':
      return pick('CASH_SHIFT', 'shiftId', 'cash-shift.difference');
    case 'sales.cash-movement.created':
    case 'sales.cash-expense.decided':
      return pick('CASH_MOVEMENT', 'movementId', 'cash-movement');
    case 'goods-receipt.confirmed':
      return pick('GOODS_RECEIPT', 'receiptId', 'goods-receipt.confirmed');
    case 'purchase-invoice.registered':
      return pick('PURCHASE_INVOICE', 'invoiceId', 'purchase-invoice.registered');
    case 'supplier-payment.paid':
      return pick('SUPPLIER_PAYMENT', 'paymentId', 'supplier-payment.paid');
    case 'import-file.confirmed':
      return pick('IMPORT_FILE', 'importFileId', 'import-file.confirmed');
    case 'collection.registered':
      return pick('COLLECTION', 'collectionId', 'collection.registered');
    case 'collection.cancelled':
      return pick('COLLECTION', 'collectionId', 'collection.cancelled');
    case 'store-credit.refunded':
      return pick('STORE_CREDIT_REFUND', 'refundId', 'store-credit.refunded');
    case 'store-credit.refund-cancelled':
      return pick('STORE_CREDIT_REFUND', 'refundId', 'store-credit.refund-cancelled');
    case 'bank-movement.registered':
      return pick('BANK_MOVEMENT', 'movementId', 'bank-movement.registered');
    case 'bank-movement.cancelled':
      return pick('BANK_MOVEMENT', 'movementId', 'bank-movement.cancelled');
    case 'fixed-asset.registered':
      return pick('FIXED_ASSET', 'assetId', 'fixed-asset.registered');
    case 'fixed-asset.disposed':
      return pick('FIXED_ASSET', 'assetId', 'fixed-asset.disposed');
    case 'depreciation-run.posted':
      return pick('DEPRECIATION_RUN', 'runId', 'depreciation-run.posted');
    case 'depreciation-run.cancelled':
      return pick('DEPRECIATION_RUN', 'runId', 'depreciation-run.cancelled');
    case 'tax-return.filed':
      return pick('TAX_RETURN', 'returnId', `tax-return.filed:${cycleOf(payload)}`);
    case 'tax-return.reopened':
      return pick('TAX_RETURN', 'returnId', `tax-return.reopened:${cycleOf(payload)}`);
    case 'tax-return.paid':
      return pick('TAX_RETURN', 'returnId', 'tax-return.paid');
    case 'iue.provisioned':
      return pick('TAX_RETURN', 'returnId', 'iue.provisioned');
    default:
      return null;
  }
}

/** The filing cycle of a tax return event: a reopened return that is filed again books under a new cycle. */
const cycleOf = (payload: Payload): number => (typeof payload['cycle'] === 'number' ? payload['cycle'] : 0);

/** What reading the document produced: nothing to book, a reason to wait, or the entry to write. */
export type Prepared =
  | { kind: 'SKIP'; reason: string }
  | { kind: 'PENDING'; code: PendingReasonCode; detail?: string | null; sourceNumber?: string | null; sourceDate?: Date | null }
  | { kind: 'ENTRY'; day: string; sourceNumber: string | null; sourceDate: Date; build: (resolve: RoleResolver) => BuildResult };
