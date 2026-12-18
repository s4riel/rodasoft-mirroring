import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, periodDelta, type ReportColumn, type ReportKpi, type ReportResult, type ReportRow } from '@rodasoft/domain';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService, type ScopeRange } from '../common/report-scope.service';
import { inBranches, ofCompany } from '../common/report-sql';
import { ReportUserService } from '../common/report-user.service';
import type { PurchasesBySupplierQueryDto, ToReceiveQueryDto } from './purchasing-report.dto';

const MAX_ROWS = 5000;
/** The orders that still expect goods: approved or sent, partly received, or travelling as an import. */
const OPEN_ORDER_STATUSES = ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'IN_IMPORT'];

interface SupplierRaw {
  key: string;
  label: string;
  invoices: number;
  total: string;
}

/**
 * HU-REP-03. Purchases come from the registered purchase invoices (a draft or voided one is not a purchase), in Bs: a USD invoice counts with the
 * exchange rate it was registered with. An invoice belongs to the branch of its purchase order (or of its goods receipt); one without either is a
 * company-level purchase, which only a user who sees every branch gets (a restricted scope leaves it out instead of guessing a branch).
 */
@Injectable()
export class PurchasingReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
    private readonly users: ReportUserService,
  ) {}

  /** Purchases by supplier and period, with the previous period of the same length when asked. */
  async bySupplier(query: PurchasesBySupplierQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve(query);
    return this.reader.read(async (tx, companyId) => {
      const current = await this.suppliers(tx, companyId, scope, scope, query.supplierId);
      const previous = scope.previous ? await this.suppliers(tx, companyId, scope.previous, scope, query.supplierId) : null;
      const previousByKey = previous ? new Map(previous.map((r) => [r.key, Decimal.of(r.total)])) : null;
      const sum = (list: SupplierRaw[]) => list.reduce((acc, r) => acc.add(Decimal.of(r.total)), Decimal.zero());
      const count = (list: SupplierRaw[]) => list.reduce((acc, r) => acc + r.invoices, 0);
      const total = sum(current);
      const previousTotal = previous ? sum(previous) : null;
      const invoices = count(current);

      const columns: ReportColumn[] = [
        { key: 'name', label: 'Proveedor', kind: 'text' },
        { key: 'invoices', label: 'Facturas', kind: 'number' },
        { key: 'total', label: 'Total comprado (Bs)', kind: 'money' },
        { key: 'share', label: '% del total', kind: 'percent' },
        ...(previousByKey
          ? [
              { key: 'previous', label: 'Período anterior', kind: 'money' as const },
              { key: 'delta', label: 'Variación', kind: 'money' as const },
              { key: 'deltaPct', label: 'Variación %', kind: 'percent' as const },
            ]
          : []),
      ];
      const rows: ReportRow[] = current.map((r) => {
        const amount = Decimal.of(r.total);
        const row: ReportRow = { id: r.key, name: r.label, invoices: r.invoices, total: amount.toString(), share: total.isZero() ? '0.00' : amount.mul(100, 6).div(total, 2).toString() };
        if (previousByKey) {
          const prior = previousByKey.get(r.key) ?? Decimal.zero();
          const { delta, pct } = periodDelta(amount, prior);
          Object.assign(row, { previous: prior.toString(), delta: delta.toString(), deltaPct: pct?.toString() ?? null });
        }
        return row;
      });
      const totalsRow: Partial<ReportRow> = { name: 'Total', invoices, total: total.toString(), share: total.isZero() ? '0.00' : '100.00' };
      if (previousTotal) {
        const { delta, pct } = periodDelta(total, previousTotal);
        Object.assign(totalsRow, { previous: previousTotal.toString(), delta: delta.toString(), deltaPct: pct?.toString() ?? null });
      }
      const kpis: ReportKpi[] = [
        { key: 'total-purchased', value: total.toString(), ...(previousTotal ? { previous: previousTotal.toString() } : {}), unit: 'BOB' },
        { key: 'purchase-invoices', value: String(invoices), ...(previous ? { previous: String(count(previous)) } : {}), unit: 'count' },
        { key: 'suppliers', value: String(current.length), ...(previous ? { previous: String(previous.length) } : {}), unit: 'count' },
      ];
      const top = rows.slice(0, 10);
      return {
        columns,
        range: { from: scope.from, to: scope.to },
        ...(scope.previous ? { comparison: { from: scope.previous.from, to: scope.previous.to } } : {}),
        kpis,
        series: [
          {
            key: 'purchases',
            label: 'Compras por proveedor',
            points: top.map((r) => ({ x: String(r.name), y: String(r.total) })),
            ...(previousByKey ? { compare: top.map((r) => ({ x: String(r.name), y: String(r.previous) })) } : {}),
          },
        ],
        rows,
        totals: totalsRow,
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** Ordered − received per open order and product. Value (at the order's unit cost, in Bs) only with `inventory.costs.view`. */
  async toReceive(query: ToReceiveQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const includeCost = await this.users.canViewCosts();
    return this.reader.read(async (tx, companyId) => {
      const raw = await tx.$queryRaw<
        { id: string; order_number: string; supplier: string; code: string; name: string; warehouse: string; ordered: number; received: number; expected_at: Date; value: string }[]
      >`
        SELECT poi.id::text AS id, po.number AS order_number, s.name AS supplier, p.manufacturer_code AS code, p.name,
               b.name || ' · ' || w.name AS warehouse, poi.quantity AS ordered, poi.received_quantity AS received, po.expected_at,
               ((poi.quantity - poi.received_quantity) * poi.unit_cost * po.exchange_rate)::text AS value
        FROM purchase_order_items poi
        JOIN purchase_orders po ON po.id = poi.purchase_order_id AND po.company_id = poi.company_id
        JOIN suppliers s ON s.id = po.supplier_id
        JOIN products p ON p.id = poi.product_id
        JOIN warehouses w ON w.id = po.warehouse_id
        JOIN branches b ON b.id = w.branch_id
        WHERE ${ofCompany(Prisma.sql`po.company_id`, companyId)} AND ${inBranches(Prisma.sql`w.branch_id`, scope)}
          AND po.status::text = ANY(${OPEN_ORDER_STATUSES}::text[]) AND poi.quantity > poi.received_quantity
          ${query.supplierId ? Prisma.sql`AND po.supplier_id = ${query.supplierId}::uuid` : Prisma.empty}
        ORDER BY po.expected_at, po.number, p.manufacturer_code
        LIMIT ${MAX_ROWS}`;
      let pendingUnits = 0;
      let pendingValue = Decimal.zero();
      const orders = new Set<string>();
      const rows: ReportRow[] = raw.map((r) => {
        const pending = r.ordered - r.received;
        pendingUnits += pending;
        orders.add(r.order_number);
        const value = Decimal.of(r.value, 6).mul(1, 2);
        pendingValue = pendingValue.add(value);
        return {
          id: r.id,
          order: r.order_number,
          supplier: r.supplier,
          code: r.code,
          name: r.name,
          warehouse: r.warehouse,
          ordered: r.ordered,
          received: r.received,
          pending,
          expectedAt: r.expected_at.toISOString().slice(0, 10),
          ...(includeCost ? { value: value.toString() } : {}),
        };
      });
      const columns: ReportColumn[] = [
        { key: 'order', label: 'Orden', kind: 'text' },
        { key: 'supplier', label: 'Proveedor', kind: 'text' },
        { key: 'code', label: 'Código', kind: 'text' },
        { key: 'name', label: 'Producto', kind: 'text' },
        { key: 'warehouse', label: 'Sucursal · almacén', kind: 'text' },
        { key: 'ordered', label: 'Pedido', kind: 'number' },
        { key: 'received', label: 'Recibido', kind: 'number' },
        { key: 'pending', label: 'Por recibir', kind: 'number' },
        { key: 'expectedAt', label: 'Llegada esperada', kind: 'date' },
        ...(includeCost ? [{ key: 'value', label: 'Valor por recibir (Bs)', kind: 'money' as const }] : []),
      ];
      return {
        columns,
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'pending-items', value: String(pendingUnits), unit: 'count' },
          { key: 'open-orders', value: String(orders.size), unit: 'count' },
          ...(includeCost ? [{ key: 'pending-value', value: pendingValue.toString(), unit: 'BOB' as const }] : []),
        ],
        rows,
        totals: { order: 'Total', pending: pendingUnits, ...(includeCost ? { value: pendingValue.toString() } : {}) },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  // ── queries ────────────────────────────────────────────────────────────────

  private suppliers(tx: Prisma.TransactionClient, companyId: string, range: ScopeRange, scope: { branchIds: string[] | null }, supplierId: string | undefined): Promise<SupplierRaw[]> {
    // company-level invoices (no order, no receipt) have no branch: they only show when the scope is every branch
    const branch = scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`COALESCE(po.branch_id, gr.branch_id) = ANY(${scope.branchIds}::uuid[])`;
    return tx.$queryRaw<SupplierRaw[]>`
      SELECT s.id::text AS key, s.name AS label, COUNT(*)::int AS invoices, SUM(pi.total * pi.exchange_rate)::text AS total
      FROM purchase_invoices pi
      JOIN suppliers s ON s.id = pi.supplier_id
      LEFT JOIN purchase_orders po ON po.id = pi.purchase_order_id
      LEFT JOIN goods_receipts gr ON gr.id = pi.goods_receipt_id
      WHERE ${ofCompany(Prisma.sql`pi.company_id`, companyId)} AND pi.status IN ('REGISTERED', 'OBSERVED')
        AND pi.date >= ${range.from}::date AND pi.date <= ${range.to}::date AND ${branch}
        ${supplierId ? Prisma.sql`AND pi.supplier_id = ${supplierId}::uuid` : Prisma.empty}
      GROUP BY s.id, s.name
      ORDER BY SUM(pi.total * pi.exchange_rate) DESC, s.name
      LIMIT ${MAX_ROWS}`;
  }
}
