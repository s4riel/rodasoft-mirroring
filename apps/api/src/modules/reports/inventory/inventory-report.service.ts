import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, inventoryTurnover, reportRangeDays, type ReportColumn, type ReportKpi, type ReportResult, type ReportRow } from '@rodasoft/domain';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService, type ReportScope } from '../common/report-scope.service';
import { inBranches, ofCompany } from '../common/report-sql';
import { ReportUserService } from '../common/report-user.service';
import type { InventoryQueryDto, NoMovementQueryDto, ValuationGroup, ValuationQueryDto } from './inventory-report.dto';

const DEFAULT_NO_MOVEMENT_DAYS = 90;
const MAX_ROWS = 5000;

/**
 * HU-REP-02. Stock comes from `stock_levels` and its movements; value = quantity × `Product.cost` (one average cost per product: there is no
 * per-warehouse cost). Cost columns exist only with `inventory.costs.view`. Every query carries the company and the branches of the scope.
 */
@Injectable()
export class InventoryReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
    private readonly users: ReportUserService,
  ) {}

  /** Stock where it is, valued at the average cost, grouped by warehouse, category, brand or product. */
  async valuation(query: ValuationQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const includeCost = await this.users.canViewCosts();
    const group: ValuationGroup = query.groupBy ?? 'warehouse';
    return this.reader.read(async (tx, companyId) => {
      const where = this.levelWhere(companyId, scope, query);
      const dim = VALUATION_DIMENSIONS[group];
      const rowsRaw = await tx.$queryRaw<{ key: string; label: string; items: number; quantity: number; value: string }[]>`
        SELECT ${dim.key} AS key, ${dim.label} AS label, COUNT(DISTINCT sl.product_id)::int AS items, SUM(sl.quantity)::int AS quantity,
               COALESCE(SUM(sl.quantity * COALESCE(p.cost, 0)), 0)::text AS value
        FROM stock_levels sl
        JOIN products p ON p.id = sl.product_id
        JOIN warehouses w ON w.id = sl.warehouse_id
        ${dim.joins}
        WHERE ${where} AND sl.quantity > 0
        GROUP BY 1, 2
        ORDER BY ${includeCost ? Prisma.sql`SUM(sl.quantity * COALESCE(p.cost, 0))` : Prisma.sql`SUM(sl.quantity)`} DESC, 2
        LIMIT ${MAX_ROWS}`;
      const [totals] = await tx.$queryRaw<{ items: number; quantity: number; value: string; below: number }[]>`
        SELECT COUNT(DISTINCT sl.product_id)::int AS items, COALESCE(SUM(sl.quantity), 0)::int AS quantity,
               COALESCE(SUM(sl.quantity * COALESCE(p.cost, 0)), 0)::text AS value,
               COUNT(*) FILTER (WHERE t.min_stock IS NOT NULL AND sl.quantity < t.min_stock)::int AS below
        FROM stock_levels sl JOIN products p ON p.id = sl.product_id JOIN warehouses w ON w.id = sl.warehouse_id
        LEFT JOIN stock_thresholds t ON t.product_id = sl.product_id AND t.warehouse_id = sl.warehouse_id
        WHERE ${where} AND sl.quantity > 0`;
      const total = Decimal.of(totals?.value ?? '0');
      const columns: ReportColumn[] = [
        { key: 'name', label: GROUP_LABELS[group], kind: 'text' },
        { key: 'items', label: 'Productos', kind: 'number' },
        { key: 'quantity', label: 'Unidades', kind: 'number' },
        ...(includeCost ? [{ key: 'value', label: 'Valor a costo promedio', kind: 'money' as const }, { key: 'share', label: '% del valor', kind: 'percent' as const }] : []),
      ];
      const rows: ReportRow[] = rowsRaw.map((r) => ({
        id: r.key,
        name: r.label,
        items: r.items,
        quantity: r.quantity,
        ...(includeCost ? { value: Decimal.of(r.value).toString(), share: total.isZero() ? '0.00' : Decimal.of(r.value).mul(100, 6).div(total, 2).toString() } : {}),
      }));
      const kpis: ReportKpi[] = [
        ...(includeCost ? [{ key: 'stock-value', value: total.toString(), unit: 'BOB' as const }] : []),
        { key: 'units', value: String(totals?.quantity ?? 0), unit: 'count' },
        { key: 'items', value: String(totals?.items ?? 0), unit: 'count' },
        { key: 'below-minimum', value: String(totals?.below ?? 0), unit: 'count' },
      ];
      return {
        columns,
        range: { from: scope.from, to: scope.to },
        kpis,
        series: [{ key: 'composition', label: GROUP_LABELS[group], points: rows.slice(0, 6).map((r) => ({ x: String(r.name), y: String(includeCost ? r.value : r.quantity) })) }],
        rows,
        totals: { name: 'Total', items: totals?.items ?? 0, quantity: totals?.quantity ?? 0, ...(includeCost ? { value: total.toString(), share: total.isZero() ? '0.00' : '100.00' } : {}) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /**
   * Turnover = units sold ÷ average stock over the range (opening and closing from the kardex balances), and days of inventory = days ÷ turnover.
   * It is computed on units so the figure does not change with the permission; with `inventory.costs.view` the cost of sales and the average
   * stock value are added.
   */
  async turnover(query: InventoryQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const includeCost = await this.users.canViewCosts();
    const days = reportRangeDays(scope.from, scope.to);
    return this.reader.read(async (tx, companyId) => {
      const whereW = this.warehouseWhere(companyId, scope, query, Prisma.sql`w`);
      const rowsRaw = await tx.$queryRaw<{ id: string; code: string; name: string; sold: number; opening: number; closing: number; cost_of_sales: string; opening_value: string; closing_value: string }[]>`
        WITH opening AS (${balancesAt(companyId, scope, query, scope.fromAt)}),
             closing AS (${balancesAt(companyId, scope, query, scope.toAt)}),
             sold AS (
               SELECT m.product_id, SUM(-m.quantity)::int AS units, SUM((-m.quantity) * COALESCE(m.unit_cost, p.cost, 0)) AS cost
               FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
               WHERE ${whereW} AND m.company_id = ${companyId}::uuid AND m.type IN ('SALE', 'SALE_CANCELLATION', 'RETURN')
                 AND m.created_at >= ${scope.fromAt} AND m.created_at < ${scope.toAt}
               GROUP BY m.product_id)
        SELECT p.id::text AS id, p.manufacturer_code AS code, p.name,
               COALESCE(sold.units, 0) AS sold,
               COALESCE((SELECT SUM(o.qty) FROM opening o WHERE o.product_id = p.id), 0)::int AS opening,
               COALESCE((SELECT SUM(c.qty) FROM closing c WHERE c.product_id = p.id), 0)::int AS closing,
               COALESCE(sold.cost, 0)::text AS cost_of_sales,
               (COALESCE((SELECT SUM(o.qty) FROM opening o WHERE o.product_id = p.id), 0) * COALESCE(p.cost, 0))::text AS opening_value,
               (COALESCE((SELECT SUM(c.qty) FROM closing c WHERE c.product_id = p.id), 0) * COALESCE(p.cost, 0))::text AS closing_value
        FROM products p
        LEFT JOIN sold ON sold.product_id = p.id
        WHERE ${ofCompany(Prisma.sql`p.company_id`, companyId)} ${productFilter(query)}
          AND (sold.units IS NOT NULL OR EXISTS (SELECT 1 FROM closing c WHERE c.product_id = p.id AND c.qty > 0) OR EXISTS (SELECT 1 FROM opening o WHERE o.product_id = p.id AND o.qty > 0))
        ORDER BY COALESCE(sold.units, 0) DESC, p.manufacturer_code
        LIMIT ${MAX_ROWS}`;
      let totalSold = 0;
      let totalAverage = Decimal.zero(1);
      let totalCost = Decimal.zero();
      let totalAverageValue = Decimal.zero();
      const rows: ReportRow[] = rowsRaw.map((r) => {
        const average = Decimal.of((r.opening + r.closing) / 2, 1);
        const { turnover, daysOfInventory } = inventoryTurnover({ costOfSales: Decimal.of(r.sold, 1), averageInventory: average, days });
        totalSold += r.sold;
        totalAverage = totalAverage.add(average);
        const avgValue = Decimal.of(r.opening_value).add(Decimal.of(r.closing_value)).div(2, 2);
        totalCost = totalCost.add(Decimal.of(r.cost_of_sales, 4).mul(1, 2));
        totalAverageValue = totalAverageValue.add(avgValue);
        return {
          id: r.id,
          code: r.code,
          name: r.name,
          sold: r.sold,
          average: average.toString(),
          turnover: turnover?.toString() ?? null,
          days: daysOfInventory?.toString() ?? null,
          ...(includeCost ? { costOfSales: Decimal.of(r.cost_of_sales, 4).mul(1, 2).toString(), averageValue: avgValue.toString() } : {}),
        };
      });
      const overall = inventoryTurnover({ costOfSales: Decimal.of(totalSold, 1), averageInventory: totalAverage, days });
      const columns: ReportColumn[] = [
        { key: 'code', label: 'Código', kind: 'text' },
        { key: 'name', label: 'Producto', kind: 'text' },
        { key: 'sold', label: 'Unidades vendidas', kind: 'number' },
        { key: 'average', label: 'Stock promedio', kind: 'number' },
        { key: 'turnover', label: 'Rotación', kind: 'number' },
        { key: 'days', label: 'Días de inventario', kind: 'number' },
        ...(includeCost ? [{ key: 'costOfSales', label: 'Costo de ventas', kind: 'money' as const }, { key: 'averageValue', label: 'Inventario promedio', kind: 'money' as const }] : []),
      ];
      return {
        columns,
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'turnover', value: overall.turnover?.toString() ?? '0.00', unit: 'count' },
          { key: 'days-of-inventory', value: overall.daysOfInventory?.toString() ?? '0.0', unit: 'days' },
          ...(includeCost ? [{ key: 'cost-of-sales', value: totalCost.toString(), unit: 'BOB' as const }] : []),
        ],
        series: [{ key: 'turnover', label: 'Rotación', points: rows.filter((r) => r.turnover !== null).slice(0, 10).map((r) => ({ x: String(r.code), y: String(r.turnover) })) }],
        rows,
        totals: { name: 'Total', sold: totalSold, average: totalAverage.toString(), turnover: overall.turnover?.toString() ?? null, days: overall.daysOfInventory?.toString() ?? null, ...(includeCost ? { costOfSales: totalCost.toString(), averageValue: totalAverageValue.toString() } : {}) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** Products with stock and no movement for N days before the end of the range (default 90). */
  async noMovement(query: NoMovementQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const includeCost = await this.users.canViewCosts();
    const days = query.days ?? DEFAULT_NO_MOVEMENT_DAYS;
    return this.reader.read(async (tx, companyId) => {
      const limit = new Date(scope.toAt.getTime() - days * 24 * 60 * 60 * 1000);
      const whereW = this.warehouseWhere(companyId, scope, query, Prisma.sql`w`);
      const rowsRaw = await tx.$queryRaw<{ id: string; code: string; name: string; brand: string; stock: number; last_move: Date | null; value: string }[]>`
        SELECT p.id::text AS id, p.manufacturer_code AS code, p.name, b.name AS brand, st.qty::int AS stock, lm.last_move,
               (st.qty * COALESCE(p.cost, 0))::text AS value
        FROM products p
        JOIN brands b ON b.id = p.brand_id
        JOIN (SELECT sl.product_id, SUM(sl.quantity) AS qty FROM stock_levels sl JOIN warehouses w ON w.id = sl.warehouse_id
              WHERE ${whereW} AND sl.company_id = ${companyId}::uuid GROUP BY sl.product_id HAVING SUM(sl.quantity) > 0) st ON st.product_id = p.id
        LEFT JOIN (SELECT m.product_id, MAX(m.created_at) AS last_move FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id
                   WHERE ${whereW} AND m.company_id = ${companyId}::uuid AND m.created_at < ${scope.toAt} GROUP BY m.product_id) lm ON lm.product_id = p.id
        WHERE ${ofCompany(Prisma.sql`p.company_id`, companyId)} ${productFilter(query)} AND (lm.last_move IS NULL OR lm.last_move < ${limit})
        ORDER BY lm.last_move NULLS FIRST, p.manufacturer_code
        LIMIT ${MAX_ROWS}`;
      const dayMs = 24 * 60 * 60 * 1000;
      let totalValue = Decimal.zero();
      let totalStock = 0;
      const rows: ReportRow[] = rowsRaw.map((r) => {
        totalValue = totalValue.add(Decimal.of(r.value, 4).mul(1, 2));
        totalStock += r.stock;
        return {
          id: r.id,
          code: r.code,
          name: r.name,
          brand: r.brand,
          lastMovement: r.last_move?.toISOString() ?? null,
          daysSince: r.last_move ? Math.floor((scope.toAt.getTime() - r.last_move.getTime()) / dayMs) : null,
          stock: r.stock,
          ...(includeCost ? { value: Decimal.of(r.value, 4).mul(1, 2).toString() } : {}),
        };
      });
      return {
        columns: [
          { key: 'code', label: 'Código', kind: 'text' },
          { key: 'name', label: 'Producto', kind: 'text' },
          { key: 'brand', label: 'Marca', kind: 'text' },
          { key: 'lastMovement', label: 'Último movimiento', kind: 'date' },
          { key: 'daysSince', label: 'Días sin movimiento', kind: 'number' },
          { key: 'stock', label: 'Stock', kind: 'number' },
          ...(includeCost ? [{ key: 'value', label: 'Valor inmovilizado', kind: 'money' as const }] : []),
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [{ key: 'items', value: String(rows.length), unit: 'count' }, { key: 'units', value: String(totalStock), unit: 'count' }, ...(includeCost ? [{ key: 'immobilized-value', value: totalValue.toString(), unit: 'BOB' as const }] : [])],
        rows,
        totals: { name: 'Total', stock: totalStock, ...(includeCost ? { value: totalValue.toString() } : {}) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** Product × warehouse with stock ≤ 0 or below its minimum, with what is still to be received from open purchase orders. */
  async stockouts(query: InventoryQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    return this.reader.read(async (tx, companyId) => {
      const rowsRaw = await tx.$queryRaw<{ id: string; code: string; name: string; warehouse: string; stock: number; min_stock: number | null; incoming: number; next_expected: Date | null }[]>`
        SELECT p.id::text || ':' || w.id::text AS id, p.manufacturer_code AS code, p.name, b.name || ' · ' || w.name AS warehouse, COALESCE(sl.quantity, 0)::int AS stock, t.min_stock,
               COALESCE(inc.qty, 0)::int AS incoming, inc.next_expected
        FROM warehouses w
        JOIN branches b ON b.id = w.branch_id
        JOIN products p ON p.company_id = w.company_id AND p.status = 'ACTIVE'
        LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.warehouse_id = w.id
        LEFT JOIN stock_thresholds t ON t.product_id = p.id AND t.warehouse_id = w.id
        LEFT JOIN (SELECT poi.product_id, po.warehouse_id, SUM(poi.quantity - poi.received_quantity) AS qty, MIN(po.expected_at) AS next_expected
                   FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.purchase_order_id
                   WHERE po.company_id = ${companyId}::uuid AND po.status IN ('APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'IN_IMPORT') AND poi.quantity > poi.received_quantity
                   GROUP BY poi.product_id, po.warehouse_id) inc ON inc.product_id = p.id AND inc.warehouse_id = w.id
        WHERE ${this.warehouseWhere(companyId, scope, query, Prisma.sql`w`)} AND ${ofCompany(Prisma.sql`p.company_id`, companyId)} ${productFilter(query)}
          AND (sl.id IS NOT NULL OR t.id IS NOT NULL)
          AND (COALESCE(sl.quantity, 0) <= 0 OR (t.min_stock IS NOT NULL AND COALESCE(sl.quantity, 0) < t.min_stock))
        ORDER BY COALESCE(sl.quantity, 0), p.manufacturer_code, w.name
        LIMIT ${MAX_ROWS}`;
      const rows: ReportRow[] = rowsRaw.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        warehouse: r.warehouse,
        stock: r.stock,
        minimum: r.min_stock,
        incoming: r.incoming,
        nextExpected: r.next_expected ? r.next_expected.toISOString().slice(0, 10) : null,
      }));
      return {
        columns: [
          { key: 'code', label: 'Código', kind: 'text' },
          { key: 'name', label: 'Producto', kind: 'text' },
          { key: 'warehouse', label: 'Sucursal · almacén', kind: 'text' },
          { key: 'stock', label: 'Stock', kind: 'number' },
          { key: 'minimum', label: 'Mínimo', kind: 'number' },
          { key: 'incoming', label: 'Por recibir', kind: 'number' },
          { key: 'nextExpected', label: 'Llegada esperada', kind: 'date' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'out-of-stock', value: String(rows.filter((r) => Number(r.stock) <= 0).length), unit: 'count' },
          { key: 'below-minimum', value: String(rows.filter((r) => Number(r.stock) > 0).length), unit: 'count' },
        ],
        rows,
        generatedAt: new Date().toISOString(),
      };
    });
  }

  // ── filters ────────────────────────────────────────────────────────────────

  /** Stock-level rows of the company in the branches (and warehouse) of the scope, narrowed by brand and category. */
  private levelWhere(companyId: string, scope: ReportScope, query: InventoryQueryDto): Prisma.Sql {
    return Prisma.sql`${ofCompany(Prisma.sql`sl.company_id`, companyId)} AND ${inBranches(Prisma.sql`w.branch_id`, scope)} ${query.warehouseId ? Prisma.sql`AND w.id = ${query.warehouseId}::uuid` : Prisma.empty} ${productFilter(query)}`;
  }

  private warehouseWhere(companyId: string, scope: ReportScope, query: InventoryQueryDto, alias: Prisma.Sql): Prisma.Sql {
    return Prisma.sql`${ofCompany(Prisma.sql`${alias}.company_id`, companyId)} AND ${inBranches(Prisma.sql`${alias}.branch_id`, scope)} ${query.warehouseId ? Prisma.sql`AND ${alias}.id = ${query.warehouseId}::uuid` : Prisma.empty}`;
  }
}

/** Brand and category filters on the product alias `p`; a category includes its sub-categories. */
function productFilter(query: InventoryQueryDto): Prisma.Sql {
  return Prisma.sql`${query.brandId ? Prisma.sql`AND p.brand_id = ${query.brandId}::uuid` : Prisma.empty} ${
    query.categoryId ? Prisma.sql`AND (p.category_id = ${query.categoryId}::uuid OR p.category_id IN (SELECT c.id FROM categories c WHERE c.parent_id = ${query.categoryId}::uuid))` : Prisma.empty
  }`;
}

/** Stock per product and warehouse at an instant, from the balance after the last movement before it (the kardex). */
function balancesAt(companyId: string, scope: ReportScope, query: InventoryQueryDto, at: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (m.product_id, m.warehouse_id) m.product_id, m.warehouse_id, m.balance_after AS qty
    FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
    WHERE m.company_id = ${companyId}::uuid AND ${inBranches(Prisma.sql`w.branch_id`, scope)} ${query.warehouseId ? Prisma.sql`AND w.id = ${query.warehouseId}::uuid` : Prisma.empty} ${productFilter(query)}
      AND m.created_at < ${at}
    ORDER BY m.product_id, m.warehouse_id, m.created_at DESC, m.id DESC`;
}

const GROUP_LABELS: Record<ValuationGroup, string> = { product: 'Producto', warehouse: 'Sucursal · almacén', category: 'Categoría', brand: 'Marca' };

const VALUATION_DIMENSIONS: Record<ValuationGroup, { joins: Prisma.Sql; key: Prisma.Sql; label: Prisma.Sql }> = {
  warehouse: { joins: Prisma.sql`JOIN branches b ON b.id = w.branch_id`, key: Prisma.sql`w.id::text`, label: Prisma.sql`b.name || ' · ' || w.name` },
  product: { joins: Prisma.empty, key: Prisma.sql`p.id::text`, label: Prisma.sql`p.manufacturer_code || ' · ' || p.name` },
  brand: { joins: Prisma.sql`JOIN brands d ON d.id = p.brand_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.name` },
  category: { joins: Prisma.sql`JOIN categories d ON d.id = p.category_id`, key: Prisma.sql`d.id::text`, label: Prisma.sql`d.name` },
};
