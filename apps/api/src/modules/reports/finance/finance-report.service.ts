import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AGING_BUCKETS,
  cashFlowBuckets,
  Decimal,
  grossProfit,
  laPazToday,
  type AgingBucket,
  type CashFlowRow,
  type PayablesAging,
  type ReportColumn,
  type ReportKpi,
  type ReportResult,
  type ReportRow,
} from '@rodasoft/domain';
import { ReceivablesService } from '../../accounting/receivables/receivables.service';
import { dayStart, nextDayStart } from '../../inventory/business-days';
import { PayablesService } from '../../purchasing/payables/payables.service';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService, type ReportScope, type ScopeRange } from '../common/report-scope.service';
import { inBranches, inRange, ofCompany } from '../common/report-sql';
import { ReportUserService } from '../common/report-user.service';
import { reportErrors } from '../reports.errors';
import { DIMENSIONS, factsSql, filterOf } from '../sales/sales-report.sql';
import { SalesReportService } from '../sales/sales-report.service';
import type { AgingQueryDto, CashFlowQueryDto, GrossProfitGroup, GrossProfitQueryDto } from './finance-report.dto';

const LA_PAZ = 'America/La_Paz';
const MAX_ROWS = 1000;

/** The concepts of the cash flow, in the order the table shows them. */
export const CASH_FLOW_CONCEPTS = {
  cashSales: 'Ventas al contado',
  collections: 'Cobranzas',
  supplierPayments: 'Pagos a proveedores',
  cashExpenses: 'Gastos de caja',
  cashRefunds: 'Devoluciones en efectivo',
  bankIncome: 'Otros ingresos bancarios',
  bankExpenses: 'Otros egresos bancarios',
} as const;

const INFLOW_CONCEPTS: string[] = [CASH_FLOW_CONCEPTS.cashSales, CASH_FLOW_CONCEPTS.collections, CASH_FLOW_CONCEPTS.bankIncome];

const RECEIVABLE_LABELS: Record<AgingBucket, string> = { CURRENT: 'Por vencer', DAYS_1_30: '1 a 30 días', DAYS_31_60: '31 a 60 días', DAYS_61_90: '61 a 90 días', OVER_90: 'Más de 90 días' };
const PAYABLE_BUCKETS = [
  { key: 'bucket0to30', label: '0 a 30 días' },
  { key: 'bucket31to60', label: '31 a 60 días' },
  { key: 'bucket61to90', label: '61 a 90 días' },
  { key: 'over90', label: 'Más de 90 días' },
] as const satisfies readonly { key: keyof PayablesAging; label: string }[];

const GROUP_LABELS: Record<GrossProfitGroup, string> = { month: 'Mes', branch: 'Sucursal', category: 'Categoría' };
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dmyShort = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/**
 * HU-REP-04. Aging delegates to the owners (`ReceivablesService.aging`, `PayablesService.agingBySupplier`), so the figures cannot drift from their
 * screens. Gross profit reuses the sales SQL of block B (net sales and the cost of the `SALE`/`RETURN` movements, `Product.cost` as fallback). The
 * cash flow reads documents, never the ledger, and counts each peso once (see `cashFlowRows`).
 */
@Injectable()
export class FinanceReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
    private readonly users: ReportUserService,
    private readonly sales: SalesReportService,
    private readonly receivables: ReceivablesService,
    private readonly payables: PayablesService,
  ) {}

  /** What customers owe or what the company owes, by age bucket. A picture of today's balances: the range does not filter it. */
  async aging(query: AgingQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const side = query.side ?? 'receivables';
    return side === 'receivables' ? this.receivablesAging(scope) : this.payablesAging(scope);
  }

  private async receivablesAging(scope: ReportScope): Promise<ReportResult<ReportRow>> {
    const report = await this.receivables.aging({ asOf: laPazToday(new Date()) });
    const columns: ReportColumn[] = [
      { key: 'code', label: 'Código', kind: 'text' },
      { key: 'name', label: 'Cliente', kind: 'text' },
      ...AGING_BUCKETS.map((bucket): ReportColumn => ({ key: bucket, label: RECEIVABLE_LABELS[bucket], kind: 'money' })),
      { key: 'total', label: 'Total (Bs)', kind: 'money' },
    ];
    const rows: ReportRow[] = report.rows.map((r) => ({ id: r.customerId, code: r.code, name: r.name, ...r.buckets, total: r.total }));
    const overdue = Decimal.of(report.totals.total).sub(Decimal.of(report.totals.CURRENT));
    return {
      columns,
      range: { from: scope.from, to: scope.to },
      kpis: [
        { key: 'receivables-total', value: report.totals.total, unit: 'BOB' },
        { key: 'receivables-overdue', value: overdue.toString(), unit: 'BOB' },
        { key: 'debtors', value: String(rows.length), unit: 'count' },
      ],
      series: [{ key: 'aging', label: 'Por cobrar por antigüedad', points: AGING_BUCKETS.map((bucket) => ({ x: RECEIVABLE_LABELS[bucket], y: report.totals[bucket] })) }],
      rows,
      totals: { name: 'Total', ...Object.fromEntries(AGING_BUCKETS.map((bucket) => [bucket, report.totals[bucket]])), total: report.totals.total },
      generatedAt: new Date().toISOString(),
    };
  }

  private async payablesAging(scope: ReportScope): Promise<ReportResult<ReportRow>> {
    const report = await this.payables.agingBySupplier(laPazToday(new Date()));
    const columns: ReportColumn[] = [
      { key: 'name', label: 'Proveedor', kind: 'text' },
      ...PAYABLE_BUCKETS.map((bucket): ReportColumn => ({ key: bucket.key, label: bucket.label, kind: 'money' })),
      { key: 'total', label: 'Total (Bs)', kind: 'money' },
    ];
    const rows: ReportRow[] = report.rows.map((r) => ({ id: r.supplierId, name: r.name, ...r.aging }));
    return {
      columns,
      range: { from: scope.from, to: scope.to },
      kpis: [
        { key: 'payables-total', value: report.totals.total, unit: 'BOB' },
        { key: 'payables-over-60', value: Decimal.of(report.totals.bucket61to90).add(Decimal.of(report.totals.over90)).toString(), unit: 'BOB' },
        { key: 'creditors', value: String(rows.length), unit: 'count' },
      ],
      series: [{ key: 'aging', label: 'Por pagar por antigüedad', points: PAYABLE_BUCKETS.map((bucket) => ({ x: bucket.label, y: report.totals[bucket.key] })) }],
      rows,
      totals: { name: 'Total', ...report.totals },
      generatedAt: new Date().toISOString(),
    };
  }

  /** Money in and out by week or month and concept, in Bs. */
  async cashFlow(query: CashFlowQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const granularity = query.granularity ?? 'month';
    const flows = await this.reader.read((tx, companyId) => this.cashFlowRows(tx, companyId, scope));
    const buckets = cashFlowBuckets(flows, granularity, scope.from, scope.to);
    const label = (start: string, end: string): string => (granularity === 'month' ? `${MONTH_NAMES[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}` : `${dmyShort(start)} – ${dmyShort(end)}`);

    const columns: ReportColumn[] = [
      { key: 'concept', label: 'Concepto', kind: 'text' },
      ...buckets.map((b): ReportColumn => ({ key: `p${b.start}`, label: label(b.start, b.end), kind: 'money' })),
      { key: 'total', label: 'Total (Bs)', kind: 'money' },
    ];
    const sum = (values: string[]): Decimal => values.reduce((acc, v) => acc.add(Decimal.of(v)), Decimal.zero());
    const conceptRow = (concept: string): ReportRow => {
      const values = buckets.map((b) => b.byConcept[concept] ?? '0.00');
      return { id: concept, concept, ...Object.fromEntries(buckets.map((b, i) => [`p${b.start}`, values[i]])), total: sum(values).toString() };
    };
    const present = (concept: string): boolean => buckets.some((b) => concept in b.byConcept);
    const inConcepts = Object.values(CASH_FLOW_CONCEPTS).filter((c) => INFLOW_CONCEPTS.includes(c));
    const outConcepts = Object.values(CASH_FLOW_CONCEPTS).filter((c) => !INFLOW_CONCEPTS.includes(c));
    const summary = (id: string, name: string, pick: (b: (typeof buckets)[number]) => string): ReportRow => {
      const values = buckets.map(pick);
      return { id, concept: name, ...Object.fromEntries(buckets.map((b, i) => [`p${b.start}`, values[i]])), total: sum(values).toString() };
    };
    const totalIn = summary('total-in', 'Total entradas', (b) => b.inflow);
    const totalOut = summary('total-out', 'Total salidas', (b) => b.outflow);
    const net = summary('net', 'Flujo neto', (b) => b.net);
    const rows: ReportRow[] = [...inConcepts.filter(present).map(conceptRow), totalIn, ...outConcepts.filter(present).map(conceptRow), totalOut, net];

    const kpis: ReportKpi[] = [
      { key: 'cash-inflows', value: String(totalIn.total), unit: 'BOB' },
      { key: 'cash-outflows', value: String(totalOut.total), unit: 'BOB' },
      { key: 'cash-net', value: String(net.total), unit: 'BOB' },
    ];
    return {
      columns,
      range: { from: scope.from, to: scope.to },
      kpis,
      series: [
        { key: 'net', label: 'Flujo neto', points: buckets.map((b) => ({ x: label(b.start, b.end), y: b.net })) },
        { key: 'inflow', label: 'Entradas', points: buckets.map((b) => ({ x: label(b.start, b.end), y: b.inflow })) },
        { key: 'outflow', label: 'Salidas', points: buckets.map((b) => ({ x: label(b.start, b.end), y: b.outflow })) },
      ],
      rows,
      // no footer: the last row is already the net flow of the whole range
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * The money that moved, one row per day and concept. Each source is a document and each peso is counted once:
   *  - in: payments of the sales that are not on credit (what the sale kept, net of the change) and the tenders of the registered collections
   *    (a tender paid with store credit moves no money);
   *  - out: paid supplier payments, posted cash expenses, cash refunds of returns and of store credit and the bank movements nobody else records (`CHARGE`, `ITF`, `INTEREST`).
   * Left out on purpose because another row already has them: `CashMovement` `SALE_PAYMENT`/`INCOME` (the sale payment, the bank withdrawal), the cash
   * expense a bank deposit writes (`BANK_DEPOSIT`: cash moving to the bank), the cancellation refund (the sale is out of the flow), and the bank
   * `DEPOSIT`/`WITHDRAWAL`/`TRANSFER` (cash moving between its own places, or the collection or payment it settles).
   * Collections, supplier payments and bank movements have no branch of their own: a collection takes the branch of its cash shift, the others are
   * company-level and appear only when the scope is every branch.
   */
  private async cashFlowRows(tx: Prisma.TransactionClient, companyId: string, scope: ReportScope): Promise<CashFlowRow[]> {
    const day = (column: Prisma.Sql): Prisma.Sql => Prisma.sql`(${column} AT TIME ZONE ${LA_PAZ})::date`;
    const dateIn = Prisma.sql`>= ${scope.from}::date`;
    const companyWide = scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`FALSE`;
    const shiftBranch = scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`cr.branch_id = ANY(${scope.branchIds}::uuid[])`;
    const raw = await tx.$queryRaw<{ day: string; concept: string; direction: 'IN' | 'OUT'; amount: string }[]>`
      SELECT f.day::text AS day, f.concept, f.direction, SUM(f.amount)::text AS amount FROM (
        SELECT ${day(Prisma.sql`s.created_at`)} AS day, ${CASH_FLOW_CONCEPTS.cashSales}::text AS concept, 'IN'::text AS direction, (p.amount - p.change) AS amount
        FROM sale_payments p JOIN sales s ON s.id = p.sale_id
        WHERE ${ofCompany(Prisma.sql`s.company_id`, companyId)} AND p.method::text <> 'CREDIT' AND s.status::text <> 'CANCELLED'
          AND (p.provider_status IS NULL OR p.provider_status::text = 'CONFIRMED') AND ${inRange(Prisma.sql`s.created_at`, scope)} AND ${inBranches(Prisma.sql`s.branch_id`, scope)}
        UNION ALL
        SELECT c.date, ${CASH_FLOW_CONCEPTS.collections}::text, 'IN'::text, ct.amount
        FROM collection_tenders ct
        JOIN collections c ON c.id = ct.collection_id
        LEFT JOIN cash_shifts sh ON sh.id = c.shift_id
        LEFT JOIN cash_registers cr ON cr.id = sh.register_id
        WHERE ${ofCompany(Prisma.sql`c.company_id`, companyId)} AND c.status::text = 'REGISTERED' AND ct.method::text <> 'STORE_CREDIT'
          AND c.date ${dateIn} AND c.date <= ${scope.to}::date AND (${scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`(c.shift_id IS NOT NULL AND ${shiftBranch})`})
        UNION ALL
        SELECT sp.date, ${CASH_FLOW_CONCEPTS.supplierPayments}::text, 'OUT'::text, sp.total * sp.exchange_rate
        FROM supplier_payments sp
        WHERE ${ofCompany(Prisma.sql`sp.company_id`, companyId)} AND sp.status::text = 'PAID' AND sp.date ${dateIn} AND sp.date <= ${scope.to}::date AND ${companyWide}
        UNION ALL
        SELECT ${day(Prisma.sql`m.created_at`)}, CASE WHEN m.type::text = 'EXPENSE' THEN ${CASH_FLOW_CONCEPTS.cashExpenses}::text ELSE ${CASH_FLOW_CONCEPTS.cashRefunds}::text END, 'OUT'::text, m.amount
        FROM cash_movements m
        JOIN cash_shifts sh ON sh.id = m.shift_id
        JOIN cash_registers cr ON cr.id = sh.register_id
        WHERE ${ofCompany(Prisma.sql`m.company_id`, companyId)} AND m.status::text = 'POSTED' AND ${inRange(Prisma.sql`m.created_at`, scope)} AND ${shiftBranch}
          AND ((m.type::text = 'EXPENSE' AND COALESCE(m.ref_type, '') NOT IN ('BANK_DEPOSIT', 'BANK_WITHDRAWAL_CANCEL'))
               OR (m.type::text = 'REFUND' AND m.ref_type IN ('SALE_RETURN', 'STORE_CREDIT_REFUND')))
        UNION ALL
        SELECT bm.date, CASE WHEN bm.type::text = 'INTEREST' THEN ${CASH_FLOW_CONCEPTS.bankIncome}::text ELSE ${CASH_FLOW_CONCEPTS.bankExpenses}::text END,
               CASE WHEN bm.type::text = 'INTEREST' THEN 'IN'::text ELSE 'OUT'::text END,
               bm.amount * CASE WHEN bm.currency::text = 'BOB' THEN 1 ELSE COALESCE(bm.exchange_rate, 1) END
        FROM bank_movements bm
        WHERE ${ofCompany(Prisma.sql`bm.company_id`, companyId)} AND bm.status::text = 'REGISTERED' AND bm.type::text IN ('CHARGE', 'ITF', 'INTEREST')
          AND bm.shift_id IS NULL AND bm.date ${dateIn} AND bm.date <= ${scope.to}::date AND ${companyWide}
      ) f
      GROUP BY 1, 2, 3
      ORDER BY 1, 2`;
    return raw.map((r) => ({ day: r.day, concept: r.concept, direction: r.direction, amount: r.amount }));
  }

  /** Gross profit by month, branch or category: net sales and cost of sales are block B's, so the totals equal the sales report. */
  async grossProfit(query: GrossProfitQueryDto): Promise<ReportResult<ReportRow>> {
    if (!(await this.users.canViewCosts())) throw reportErrors.costsRequired();
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const group = query.groupBy ?? 'month';
    return this.reader.read(async (tx, companyId) => {
      const whole = filterOf(companyId, scope, scope);
      const totals = await this.sales.totals(tx, whole, true);
      const entries = group === 'month' ? await this.byMonth(tx, companyId, scope) : await this.byDimension(tx, companyId, scope, group);
      const total = grossProfit(totals.net, totals.cost.mul(1, 2));
      const rows: ReportRow[] = entries.map((e) => {
        const { profit, marginPct } = grossProfit(e.net, e.cost);
        return { id: e.key, name: e.label, net: e.net.toString(), cost: e.cost.toString(), profit: profit.toString(), marginPct: marginPct?.toString() ?? null };
      });
      return {
        columns: [
          { key: 'name', label: GROUP_LABELS[group], kind: 'text' },
          { key: 'net', label: 'Venta neta', kind: 'money' },
          { key: 'cost', label: 'Costo de ventas', kind: 'money' },
          { key: 'profit', label: 'Utilidad bruta', kind: 'money' },
          { key: 'marginPct', label: 'Margen %', kind: 'percent' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'net-sales', value: totals.net.toString(), unit: 'BOB' },
          { key: 'cost-of-sales', value: totals.cost.mul(1, 2).toString(), unit: 'BOB' },
          { key: 'gross-profit', value: total.profit.toString(), unit: 'BOB' },
          { key: 'gross-margin-pct', value: total.marginPct?.toString() ?? '0.00', unit: 'percent' },
        ],
        series: [{ key: 'profit', label: 'Utilidad bruta', points: rows.slice(0, 12).map((r) => ({ x: String(r.name), y: String(r.profit) })) }],
        rows,
        totals: { name: 'Total', net: totals.net.toString(), cost: totals.cost.mul(1, 2).toString(), profit: total.profit.toString(), marginPct: total.marginPct?.toString() ?? null },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** One entry per calendar month of the range (the first and last clamped to it), each with block B's exact totals for its days. */
  private async byMonth(tx: Prisma.TransactionClient, companyId: string, scope: ReportScope): Promise<Entry[]> {
    const entries: Entry[] = [];
    for (const month of monthsOf(scope.from, scope.to)) {
      const range: ScopeRange = { from: month.from, to: month.to, fromAt: dayStart(month.from), toAt: nextDayStart(month.to) };
      const totals = await this.sales.totals(tx, filterOf(companyId, range, scope), true);
      entries.push({ key: month.key, label: `${MONTH_NAMES[Number(month.key.slice(5, 7)) - 1]} ${month.key.slice(0, 4)}`, net: totals.net, cost: totals.cost.mul(1, 2) });
    }
    return entries;
  }

  private async byDimension(tx: Prisma.TransactionClient, companyId: string, scope: ReportScope, group: 'branch' | 'category'): Promise<Entry[]> {
    const dim =
      group === 'branch'
        ? DIMENSIONS.branch
        : {
            joins: Prisma.sql`JOIN products pr ON pr.id = f.product_id LEFT JOIN categories d ON d.id = pr.category_id`,
            key: Prisma.sql`COALESCE(d.id::text, 'none')`,
            label: Prisma.sql`COALESCE(d.name, 'Sin categoría')`,
          };
    const raw = await tx.$queryRaw<{ key: string; label: string; gross: string; returns: string; cost: string }[]>`
      WITH f AS (${factsSql(filterOf(companyId, scope, scope), true)})
      SELECT ${dim.key} AS key, ${dim.label} AS label, COALESCE(SUM(f.gross), 0)::text AS gross, COALESCE(SUM(f.returns), 0)::text AS returns, COALESCE(SUM(f.cost), 0)::text AS cost
      FROM f ${dim.joins}
      GROUP BY 1, 2
      ORDER BY SUM(f.gross) - SUM(f.returns) DESC, 2
      LIMIT ${MAX_ROWS}`;
    return raw.map((r) => ({ key: r.key, label: r.label, net: Decimal.of(r.gross).sub(Decimal.of(r.returns)), cost: Decimal.of(r.cost, 4).mul(1, 2) }));
  }
}

interface Entry {
  key: string;
  label: string;
  net: Decimal;
  cost: Decimal;
}

/** The calendar months a range touches, each clamped to the range: `2026-11-20..2026-12-05` → November 20–30 and December 1–5. */
export function monthsOf(from: string, to: string): { key: string; from: string; to: string }[] {
  const months: { key: string; from: string; to: string }[] = [];
  let cursor = from;
  while (cursor <= to) {
    const key = cursor.slice(0, 7);
    const year = Number(key.slice(0, 4));
    const month = Number(key.slice(5, 7));
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const end = last < to ? last : to;
    months.push({ key, from: cursor, to: end });
    cursor = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  }
  return months;
}
