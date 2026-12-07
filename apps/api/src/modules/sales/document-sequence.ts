import { printSeriesNumber, SALES_DOCUMENT_SERIES, type SalesDocumentSeries } from '@rodasoft/domain';
import type { TenantTransaction } from '../../common/prisma/prisma.service';

interface Counter {
  last: bigint;
  prefix: string | null;
  padding: number | null;
}

/**
 * Next number of a series, printed with the prefix and the digits the company chose in Settings → Numeración (HU-CFG-04), or the
 * series defaults when it chose none.
 *
 * A series is company + document type + branch. With the `branchId` of the document (and the branch has a short code) the number
 * comes from the series of that branch and prints the short code: `V-HK-000231`. Without a branch it comes from the company-wide
 * series, which is also the one of the documents that have no branch (suppliers, quotes, CRM…): `V-000231`.
 *
 * The upsert locks the series row until the transaction ends, so two documents never take the same number and a rolled-back
 * document leaves no gap. The series of a branch is created on its first number, copying the prefix and digits of the company-wide
 * row. The counter is never kept in memory.
 */
export async function nextSeriesNumber(
  tx: TenantTransaction,
  companyId: string,
  series: { key: string; prefix: string; digits: number },
  branchId?: string | null,
): Promise<string> {
  const shortCode = branchId ? await branchShortCode(tx, companyId, branchId) : null;
  if (!branchId || !shortCode) {
    const [row] = await tx.$queryRaw<Counter[]>`
      INSERT INTO document_sequences (id, company_id, key, last)
      VALUES (gen_random_uuid(), ${companyId}::uuid, ${series.key}, 1)
      ON CONFLICT (company_id, key) WHERE branch_id IS NULL DO UPDATE SET last = document_sequences.last + 1
      RETURNING last, prefix, padding`;
    return printSeriesNumber(row.prefix ?? series.prefix, row.padding ?? series.digits, Number(row.last));
  }
  const [row] = await tx.$queryRaw<Counter[]>`
    INSERT INTO document_sequences (id, company_id, key, branch_id, last, prefix, padding)
    SELECT gen_random_uuid(), ${companyId}::uuid, ${series.key}, ${branchId}::uuid, 1, template.prefix, template.padding
    FROM (SELECT 1) AS one
    LEFT JOIN document_sequences template ON template.company_id = ${companyId}::uuid AND template.key = ${series.key} AND template.branch_id IS NULL
    ON CONFLICT (company_id, key, branch_id) WHERE branch_id IS NOT NULL DO UPDATE SET last = document_sequences.last + 1
    RETURNING last, prefix, padding`;
  return printSeriesNumber(row.prefix ?? series.prefix, row.padding ?? series.digits, Number(row.last), shortCode);
}

async function branchShortCode(tx: TenantTransaction, companyId: string, branchId: string): Promise<string | null> {
  const rows = await tx.$queryRaw<{ short_code: string | null }[]>`SELECT short_code FROM branches WHERE id = ${branchId}::uuid AND company_id = ${companyId}::uuid`;
  return rows[0]?.short_code ?? null;
}

/**
 * Next number of a sales series, ready to print (`V-HK-000231`). Call it inside the transaction that creates the document, with
 * the branch of the document (omit it for a quote, which has no branch).
 */
export function nextDocumentNumber(tx: TenantTransaction, companyId: string, series: SalesDocumentSeries, branchId?: string | null): Promise<string> {
  return nextSeriesNumber(tx, companyId, SALES_DOCUMENT_SERIES[series], branchId);
}
