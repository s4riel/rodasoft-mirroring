import { printSeriesNumber, SALES_DOCUMENT_SERIES, type SalesDocumentSeries } from '@rodasoft/domain';
import type { TenantTransaction } from '../../common/prisma/prisma.service';

/**
 * Next sequence of a document series of the company. The upsert locks the `(company_id, key)` row until the transaction
 * ends, so two sales never take the same number and a rolled-back sale leaves no gap. The counter is never kept in memory.
 */
export async function nextDocumentSequence(tx: TenantTransaction, companyId: string, key: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ last: bigint }[]>`
    INSERT INTO document_sequences (id, company_id, key, last)
    VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, 1)
    ON CONFLICT (company_id, key) DO UPDATE SET last = document_sequences.last + 1
    RETURNING last`;
  return Number(row.last);
}

/**
 * Next number of a series, printed with the prefix and the digits the company chose in Settings → Numeración (HU-CFG-04), or the
 * series defaults when it chose none. The locked row gives the counter and the print format in one statement.
 */
export async function nextSeriesNumber(tx: TenantTransaction, companyId: string, series: { key: string; prefix: string; digits: number }): Promise<string> {
  const [row] = await tx.$queryRaw<{ last: bigint; prefix: string | null; padding: number | null }[]>`
    INSERT INTO document_sequences (id, company_id, key, last)
    VALUES (gen_random_uuid(), ${companyId}::uuid, ${series.key}, 1)
    ON CONFLICT (company_id, key) DO UPDATE SET last = document_sequences.last + 1
    RETURNING last, prefix, padding`;
  return printSeriesNumber(row.prefix ?? series.prefix, row.padding ?? series.digits, Number(row.last));
}

/** Next number of a sales series, ready to print (`V-000231`). Call it inside the transaction that creates the document. */
export function nextDocumentNumber(tx: TenantTransaction, companyId: string, series: SalesDocumentSeries): Promise<string> {
  return nextSeriesNumber(tx, companyId, SALES_DOCUMENT_SERIES[series]);
}
