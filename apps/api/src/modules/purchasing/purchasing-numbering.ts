import { formatPurchasingNumber, PURCHASING_DOCUMENT_SERIES, type PurchasingDocumentSeries } from '@rodasoft/domain';
import type { TenantTransaction } from '../../common/prisma/prisma.service';
import { nextDocumentSequence } from '../sales/document-sequence';

/**
 * Next number of a purchasing series, ready to print (`PR-001`, `OC-0034`). The counter row is locked until the transaction ends,
 * so ten parallel creations take ten different consecutive numbers and a rolled-back one leaves no gap. Call it inside the
 * transaction that creates the document.
 */
export async function nextPurchasingNumber(tx: TenantTransaction, companyId: string, series: PurchasingDocumentSeries): Promise<string> {
  const sequence = await nextDocumentSequence(tx, companyId, PURCHASING_DOCUMENT_SERIES[series].key);
  return formatPurchasingNumber(series, sequence);
}
