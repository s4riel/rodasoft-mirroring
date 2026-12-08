import { PURCHASING_DOCUMENT_SERIES, type PurchasingDocumentSeries } from '@rodasoft/domain';
import type { TenantTransaction } from '../../common/prisma/prisma.service';
import { nextSeriesNumber } from '../sales/document-sequence';

/**
 * Next number of a purchasing series, ready to print (`PR-001`, `OC-HK-0034`). The counter row is locked until the transaction
 * ends, so ten parallel creations take ten different consecutive numbers and a rolled-back one leaves no gap. Call it inside the
 * transaction that creates the document, with the branch of the document when the series is per branch (orders, receipts, import
 * files); suppliers and supplier payments have no branch.
 */
export function nextPurchasingNumber(tx: TenantTransaction, companyId: string, series: PurchasingDocumentSeries, branchId?: string | null): Promise<string> {
  return nextSeriesNumber(tx, companyId, PURCHASING_DOCUMENT_SERIES[series], branchId);
}
