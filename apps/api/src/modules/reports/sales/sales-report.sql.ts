import { Prisma } from '@prisma/client';
import { inBranches, inRange, ofCompany } from '../common/report-sql';
import type { ReportScope, ScopeRange } from '../common/report-scope.service';
import type { SaleOriginFilter, SalesGroup } from './sales-report.dto';

/** What every sales query needs to filter. */
export interface SalesFilter {
  companyId: string;
  range: ScopeRange;
  branchIds: string[] | null;
  origin?: SaleOriginFilter;
}

export const filterOf = (companyId: string, range: ScopeRange, scope: Pick<ReportScope, 'branchIds'>, origin?: SaleOriginFilter): SalesFilter => ({ companyId, range, branchIds: scope.branchIds, origin });

const originOf = (f: SalesFilter): Prisma.Sql => (f.origin ? Prisma.sql`AND s.origin = ${f.origin}::"SaleOrigin"` : Prisma.empty);
const branchOf = (f: SalesFilter): Prisma.Sql => inBranches(Prisma.sql`s.branch_id`, f);

/** Sales that count: not cancelled (a sale waiting for its cancellation to be approved still counts). */
export const salesWhere = (f: SalesFilter): Prisma.Sql =>
  Prisma.sql`${ofCompany(Prisma.sql`s.company_id`, f.companyId)} AND s.status <> 'CANCELLED' AND ${inRange(Prisma.sql`s.created_at`, f.range)} AND ${branchOf(f)} ${originOf(f)}`;

/** Approved returns of the range, by the day they were approved. */
export const returnsWhere = (f: SalesFilter): Prisma.Sql =>
  Prisma.sql`${ofCompany(Prisma.sql`r.company_id`, f.companyId)} AND r.status = 'APPROVED' AND ${inRange(Prisma.sql`r.approved_at`, f.range)} AND ${branchOf(f)} ${originOf(f)}`;

/** Credit notes that do not come from a return (price adjustments); the ones born from a return are already inside the returns. */
export const adjustmentsWhere = (f: SalesFilter): Prisma.Sql =>
  Prisma.sql`${ofCompany(Prisma.sql`cn.company_id`, f.companyId)} AND cn.return_id IS NULL AND cn.status = 'VALID' AND ${inRange(Prisma.sql`cn.issued_at`, f.range)} AND ${branchOf(f)} ${originOf(f)}`;

/**
 * One row per sale line, return line, adjustment line and (with costs) cost movement, with the same columns so any dimension can group them. Sale
 * lines carry the sale's discount in proportion (`line_total × total / subtotal`), so the rows add up to the sales history total.
 */
export function factsSql(f: SalesFilter, includeCost: boolean): Prisma.Sql {
  const cost = includeCost
    ? Prisma.sql`
      UNION ALL
      SELECT s.id, NULL::uuid, s.branch_id, s.created_by_id, s.customer_id, m.product_id, 0::numeric, 0::numeric, 0, (-m.quantity) * COALESCE(m.unit_cost, p.cost, 0)
      FROM stock_movements m
      JOIN sales s ON s.id = m.ref_id AND s.company_id = m.company_id
      JOIN products p ON p.id = m.product_id
      WHERE m.company_id = ${f.companyId}::uuid AND m.type = 'SALE' AND m.ref_type = 'SALE' AND ${salesWhere(f)}
      UNION ALL
      SELECT s.id, NULL::uuid, s.branch_id, s.created_by_id, s.customer_id, m.product_id, 0::numeric, 0::numeric, 0, -(m.quantity * COALESCE(m.unit_cost, p.cost, 0))
      FROM stock_movements m
      JOIN sale_returns r ON r.id = m.ref_id AND r.company_id = m.company_id
      JOIN sales s ON s.id = r.sale_id
      JOIN products p ON p.id = m.product_id
      WHERE m.company_id = ${f.companyId}::uuid AND m.type = 'RETURN' AND m.ref_type = 'SALE_RETURN' AND ${returnsWhere(f)}`
    : Prisma.empty;
  return Prisma.sql`
      SELECT s.id AS sale_id, s.id AS counted_sale, s.branch_id, s.created_by_id AS seller_id, s.customer_id, si.product_id,
             COALESCE(si.line_total * s.total / NULLIF(s.subtotal, 0), 0) AS gross, 0::numeric AS returns, si.quantity AS units, 0::numeric AS cost
      FROM sales s JOIN sale_items si ON si.sale_id = s.id AND si.company_id = s.company_id
      WHERE ${salesWhere(f)}
      UNION ALL
      SELECT s.id, NULL::uuid, s.branch_id, s.created_by_id, s.customer_id, si.product_id, 0::numeric, sri.refund_amount, -sri.quantity, 0::numeric
      FROM sale_return_items sri
      JOIN sale_returns r ON r.id = sri.return_id AND r.company_id = sri.company_id
      JOIN sale_items si ON si.id = sri.sale_item_id
      JOIN sales s ON s.id = r.sale_id
      WHERE ${returnsWhere(f)}
      UNION ALL
      SELECT s.id, NULL::uuid, s.branch_id, s.created_by_id, s.customer_id, si.product_id, 0::numeric, cni.amount, 0, 0::numeric
      FROM credit_note_items cni
      JOIN credit_notes cn ON cn.id = cni.credit_note_id AND cn.company_id = cni.company_id
      JOIN sale_items si ON si.id = cni.sale_item_id
      JOIN sales s ON s.id = si.sale_id
      WHERE ${adjustmentsWhere(f)} ${cost}`;
}

/** How each dimension names and joins the facts. These fragments are fixed text, never user input (`groupBy` is validated against `SALES_GROUPS`). */
export const DIMENSIONS: Record<SalesGroup, { joins: Prisma.Sql; key: Prisma.Sql; label: Prisma.Sql }> = {
  branch: { joins: Prisma.sql`JOIN branches d ON d.id = f.branch_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.name` },
  seller: { joins: Prisma.sql`JOIN users d ON d.id = f.seller_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.name` },
  product: { joins: Prisma.sql`JOIN products d ON d.id = f.product_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.manufacturer_code || ' · ' || d.name` },
  brand: { joins: Prisma.sql`JOIN products pr ON pr.id = f.product_id JOIN brands d ON d.id = pr.brand_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.name` },
  customer: { joins: Prisma.sql`LEFT JOIN customers d ON d.id = f.customer_id`, key: Prisma.sql`COALESCE(d.id::text, 'none')`, label: Prisma.sql`COALESCE(d.name, 'Sin cliente')` },
  sector: {
    joins: Prisma.sql`LEFT JOIN customers c ON c.id = f.customer_id LEFT JOIN customer_sectors d ON d.id = c.sector_id`,
    key: Prisma.sql`COALESCE(d.id::text, 'none')`,
    label: Prisma.sql`COALESCE(d.name, 'Sin sector')`,
  },
};
