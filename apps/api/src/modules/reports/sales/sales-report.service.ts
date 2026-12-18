import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, groupPaymentMethods, salesMarginPercent, netSales, periodDelta, previousRange, type ReportColumn, type ReportKpi, type ReportPaymentMethod, type ReportResult, type ReportRow, type ReportSeries } from '@rodasoft/domain';
import { dayStart, nextDayStart } from '../../inventory/business-days';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService, type ReportScope, type ScopeRange } from '../common/report-scope.service';
import { ReportUserService } from '../common/report-user.service';
import type { SalesSummaryQueryDto, SalesOriginQueryDto, SalesGroup } from './sales-report.dto';
import { adjustmentsWhere, DIMENSIONS, factsSql, filterOf, returnsWhere, salesWhere, type SalesFilter } from './sales-report.sql';

type Tx = Prisma.TransactionClient;

interface GroupRaw {
  key: string;
  label: string;
  gross: string;
  returns: string;
  units: number;
  count: number;
  cost: string;
}

/** The sums of a range, exact (taken from the sale, return and credit-note headers, not from allocated lines). */
export interface SalesTotals {
  gross: Decimal;
  returns: Decimal;
  adjustments: Decimal;
  net: Decimal;
  units: number;
  count: number;
  cost: Decimal;
}

export const GROUP_LABELS: Record<SalesGroup, string> = { branch: 'Sucursal', seller: 'Vendedor', product: 'Producto', brand: 'Marca', sector: 'Sector', customer: 'Cliente' };


/** HU-REP-01, HU-REP-07: sales reports. Raw SQL with the company in every query; costs only for `inventory.costs.view`. */
@Injectable()
export class SalesReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
    private readonly users: ReportUserService,
  ) {}

  /** Net sales by one dimension, with the previous period when asked. */
  async summary(query: SalesSummaryQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve(query);
    const includeCost = await this.users.canViewCosts();
    const group = query.groupBy ?? 'branch';
    return this.reader.read(async (tx, companyId) => {
      const filter = filterOf(companyId, scope, scope, query.origin);
      const current = await this.groups(tx, filter, group, includeCost);
      const totals = await this.totals(tx, filter, includeCost);
      let previousByKey: Map<string, Decimal> | null = null;
      let previousTotals: SalesTotals | null = null;
      if (scope.previous) {
        const previousFilter = filterOf(companyId, scope.previous, scope, query.origin);
        previousByKey = new Map((await this.groups(tx, previousFilter, group, false)).map((r) => [r.key, Decimal.of(r.gross).sub(Decimal.of(r.returns))]));
        previousTotals = await this.totals(tx, previousFilter, includeCost);
      }
      return this.result(scope, group, current, totals, previousByKey, previousTotals, includeCost);
    });
  }

  /** Each branch against the same days of the previous month (HU-REP-07). */
  async branchMonth(query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const previous = previousRange(scope.from, scope.to, 'month');
    const previousScope: ScopeRange = { ...previous, fromAt: dayStart(previous.from), toAt: nextDayStart(previous.to) };
    return this.reader.read(async (tx, companyId) => {
      const now = await this.groups(tx, filterOf(companyId, scope, scope, query.origin), 'branch', false);
      const before = await this.groups(tx, filterOf(companyId, previousScope, scope, query.origin), 'branch', false);
      const labels = new Map([...before, ...now].map((r) => [r.key, r.label]));
      const netOf = (r?: GroupRaw): Decimal => (r ? Decimal.of(r.gross).sub(Decimal.of(r.returns)) : Decimal.zero());
      const nowBy = new Map(now.map((r) => [r.key, netOf(r)]));
      const beforeBy = new Map(before.map((r) => [r.key, netOf(r)]));
      const rows: ReportRow[] = [...labels.entries()]
        .map(([key, label]) => {
          const current = nowBy.get(key) ?? Decimal.zero();
          const prior = beforeBy.get(key) ?? Decimal.zero();
          const { delta, pct } = periodDelta(current, prior);
          return { id: key, branch: label, current: current.toString(), previous: prior.toString(), delta: delta.toString(), deltaPct: pct?.toString() ?? null };
        })
        .sort((a, b) => Decimal.of(b.current).sub(Decimal.of(a.current)).isNegative() ? -1 : 1);
      const sum = (values: Iterable<Decimal>): Decimal => [...values].reduce((acc, v) => acc.add(v), Decimal.zero());
      const currentTotal = sum(nowBy.values());
      const previousTotal = sum(beforeBy.values());
      const total = periodDelta(currentTotal, previousTotal);
      const columns: ReportColumn[] = [
        { key: 'branch', label: 'Sucursal', kind: 'text' },
        { key: 'current', label: `Venta neta ${scope.from} a ${scope.to}`, kind: 'money' },
        { key: 'previous', label: `Mes anterior ${previous.from} a ${previous.to}`, kind: 'money' },
        { key: 'delta', label: 'Variación', kind: 'money' },
        { key: 'deltaPct', label: 'Variación %', kind: 'percent' },
      ];
      return {
        columns,
        range: { from: scope.from, to: scope.to },
        comparison: previous,
        kpis: [
          { key: 'net-sales', value: currentTotal.toString(), previous: previousTotal.toString(), unit: 'BOB' },
          { key: 'delta', value: total.delta.toString(), unit: 'BOB' },
          ...(total.pct ? [{ key: 'delta-pct', value: total.pct.toString(), unit: 'percent' as const }] : []),
        ],
        series: [{ key: 'branches', label: 'Venta neta por sucursal', points: rows.map((r) => ({ x: String(r.branch), y: String(r.current) })), compare: rows.map((r) => ({ x: String(r.branch), y: String(r.previous) })) }],
        rows,
        totals: { branch: 'Total', current: currentTotal.toString(), previous: previousTotal.toString(), delta: total.delta.toString(), deltaPct: total.pct?.toString() ?? null },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** Cash, digital and credit (HU-REP-07). */
  async paymentMethods(query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve(query);
    return this.reader.read(async (tx, companyId) => {
      const current = await this.methods(tx, filterOf(companyId, scope, scope, query.origin));
      const previous = scope.previous ? await this.methods(tx, filterOf(companyId, scope.previous, scope, query.origin)) : null;
      const groups = groupPaymentMethods(current);
      const before = previous ? groupPaymentMethods(previous) : null;
      const grand = groups.cash.add(groups.digital).add(groups.credit);
      const labels: Record<ReportPaymentMethod, string> = { CASH: 'Efectivo', QR: 'QR', CARD: 'Tarjeta', TRANSFER: 'Transferencia', CREDIT: 'Crédito' };
      const counts = await this.methodCounts(tx, filterOf(companyId, scope, scope, query.origin));
      const rows: ReportRow[] = current
        .filter((m) => !Decimal.of(m.amount).isZero())
        .map((m) => ({
          id: m.method,
          method: labels[m.method],
          group: m.method === 'CASH' ? 'Efectivo' : m.method === 'CREDIT' ? 'Crédito' : 'Digital',
          count: counts.get(m.method) ?? 0,
          amount: Decimal.of(m.amount).toString(),
          share: grand.isZero() ? '0.00' : Decimal.of(m.amount).mul(100, 6).div(grand, 2).toString(),
        }));
      const kpi = (key: string, value: Decimal, prior: Decimal | undefined): ReportKpi => ({ key, value: value.toString(), ...(prior ? { previous: prior.toString() } : {}), unit: 'BOB' });
      return {
        columns: [
          { key: 'method', label: 'Medio de pago', kind: 'text' },
          { key: 'group', label: 'Grupo', kind: 'text' },
          { key: 'count', label: 'Ventas', kind: 'number' },
          { key: 'amount', label: 'Monto', kind: 'money' },
          { key: 'share', label: '% del total', kind: 'percent' },
        ],
        range: { from: scope.from, to: scope.to },
        ...(scope.previous ? { comparison: { from: scope.previous.from, to: scope.previous.to } } : {}),
        kpis: [kpi('cash', groups.cash, before?.cash), kpi('digital', groups.digital, before?.digital), kpi('credit', groups.credit, before?.credit)],
        series: [
          {
            key: 'groups',
            label: 'Ventas por medio de pago',
            points: [
              { x: 'Efectivo', y: groups.cash.toString() },
              { x: 'Digital', y: groups.digital.toString() },
              { x: 'Crédito', y: groups.credit.toString() },
            ],
          },
        ],
        rows,
        totals: { method: 'Total', amount: grand.toString(), share: grand.isZero() ? '0.00' : '100.00' },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** The sales of the range, one line each (the daily report is one day of it). */
  async daily(query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    return this.reader.read(async (tx, companyId) => {
      const filter = filterOf(companyId, scope, scope, query.origin);
      const lines = await tx.$queryRaw<
        { id: string; number: string; created_at: Date; customer: string | null; seller: string | null; branch: string; methods: string | null; total: string; status: string }[]
      >`
        SELECT s.id::text, s.number, s.created_at, i.customer_tax_name AS customer, u.name AS seller, b.name AS branch,
               (SELECT string_agg(DISTINCT p.method::text, ', ' ORDER BY p.method::text) FROM sale_payments p WHERE p.sale_id = s.id) AS methods,
               s.total::text, s.status::text
        FROM sales s
        JOIN branches b ON b.id = s.branch_id
        LEFT JOIN invoices i ON i.sale_id = s.id
        LEFT JOIN users u ON u.id = s.created_by_id
        WHERE ${salesWhere(filter)}
        ORDER BY s.created_at, s.id
        LIMIT 5000`;
      const totals = await this.totals(tx, filter, false);
      const methods = await this.methods(tx, filter);
      const groups = groupPaymentMethods(methods);
      const methodLabels: Record<string, string> = { CASH: 'Efectivo', QR: 'QR', CARD: 'Tarjeta', TRANSFER: 'Transferencia', CREDIT: 'Crédito' };
      const rows: ReportRow[] = lines.map((l) => ({
        id: l.id,
        number: l.number,
        time: l.created_at.toISOString(),
        branch: l.branch,
        customer: l.customer ?? 'Sin cliente',
        seller: l.seller ?? '',
        methods: (l.methods ?? '').split(', ').filter(Boolean).map((m) => methodLabels[m] ?? m).join(', '),
        total: Decimal.of(l.total).toString(),
        status: l.status === 'CANCELLATION_PENDING' ? 'Anulación pendiente' : 'Completada',
      }));
      return {
        columns: [
          { key: 'number', label: 'Venta', kind: 'text' },
          { key: 'time', label: 'Hora', kind: 'date' },
          { key: 'branch', label: 'Sucursal', kind: 'text' },
          { key: 'customer', label: 'Cliente', kind: 'text' },
          { key: 'seller', label: 'Vendedor', kind: 'text' },
          { key: 'methods', label: 'Medios de pago', kind: 'text' },
          { key: 'total', label: 'Total', kind: 'money' },
          { key: 'status', label: 'Estado', kind: 'text' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'net-sales', value: netSales({ gross: totals.gross, returns: totals.returns, adjustments: totals.adjustments }).toString(), unit: 'BOB' },
          { key: 'sales-count', value: String(totals.count), unit: 'count' },
          { key: 'cash', value: groups.cash.toString(), unit: 'BOB' },
          { key: 'digital', value: groups.digital.toString(), unit: 'BOB' },
          { key: 'credit', value: groups.credit.toString(), unit: 'BOB' },
        ],
        rows,
        totals: { number: 'Total', total: totals.gross.toString() },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  // ── queries ────────────────────────────────────────────────────────────────

  /** Net sales of each business day of the range (days without movement are absent), from the same headers as `totals`: the 14 days chart of the Home. */
  async dailyNet(tx: Tx, filter: SalesFilter): Promise<Map<string, Decimal>> {
    const day = (column: Prisma.Sql) => Prisma.sql`(${column} AT TIME ZONE 'America/La_Paz')::date::text`;
    const sales = await tx.$queryRaw<{ day: string; amount: string }[]>`
      SELECT ${day(Prisma.sql`s.created_at`)} AS day, SUM(s.total)::text AS amount FROM sales s WHERE ${salesWhere(filter)} GROUP BY 1`;
    const returns = await tx.$queryRaw<{ day: string; amount: string }[]>`
      SELECT ${day(Prisma.sql`r.approved_at`)} AS day, SUM(r.total)::text AS amount FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE ${returnsWhere(filter)} GROUP BY 1`;
    const adjustments = await tx.$queryRaw<{ day: string; amount: string }[]>`
      SELECT ${day(Prisma.sql`cn.issued_at`)} AS day, SUM(cn.total)::text AS amount
      FROM credit_notes cn JOIN invoices i ON i.id = cn.invoice_id JOIN sales s ON s.id = i.sale_id WHERE ${adjustmentsWhere(filter)} GROUP BY 1`;
    const net = new Map<string, Decimal>();
    const add = (rows: { day: string; amount: string }[], sign: 1 | -1) =>
      rows.forEach((row) => net.set(row.day, (net.get(row.day) ?? Decimal.zero()).add(sign === 1 ? Decimal.of(row.amount) : Decimal.of(row.amount).neg())));
    add(sales, 1);
    add(returns, -1);
    add(adjustments, -1);
    return net;
  }

  private async groups(tx: Tx, filter: SalesFilter, group: SalesGroup, includeCost: boolean): Promise<GroupRaw[]> {
    const dim = DIMENSIONS[group];
    return tx.$queryRaw<GroupRaw[]>`
      WITH f AS (${factsSql(filter, includeCost)})
      SELECT ${dim.key} AS key, ${dim.label} AS label, SUM(f.gross)::text AS gross, SUM(f.returns)::text AS returns,
             COALESCE(SUM(f.units), 0)::int AS units, COUNT(DISTINCT f.counted_sale)::int AS count, COALESCE(SUM(f.cost), 0)::text AS cost
      FROM f ${dim.joins}
      GROUP BY 1, 2
      ORDER BY SUM(f.gross) - SUM(f.returns) DESC, 2
      LIMIT 1000`;
  }

  /** Exact totals from the headers: this is the number the sales history shows. */
  async totals(tx: Tx, filter: SalesFilter, includeCost: boolean): Promise<SalesTotals> {
    const [sales] = await tx.$queryRaw<{ gross: string; count: number }[]>`SELECT COALESCE(SUM(s.total), 0)::text AS gross, COUNT(*)::int AS count FROM sales s WHERE ${salesWhere(filter)}`;
    const [units] = await tx.$queryRaw<{ units: number }[]>`
      SELECT COALESCE(SUM(si.quantity), 0)::int AS units FROM sales s JOIN sale_items si ON si.sale_id = s.id AND si.company_id = s.company_id WHERE ${salesWhere(filter)}`;
    const [returns] = await tx.$queryRaw<{ amount: string }[]>`
      SELECT COALESCE(SUM(r.total), 0)::text AS amount FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE ${returnsWhere(filter)}`;
    const [adjustments] = await tx.$queryRaw<{ amount: string }[]>`
      SELECT COALESCE(SUM(cn.total), 0)::text AS amount FROM credit_notes cn JOIN invoices i ON i.id = cn.invoice_id JOIN sales s ON s.id = i.sale_id WHERE ${adjustmentsWhere(filter)}`;
    let cost = Decimal.zero(4);
    if (includeCost) {
      const [row] = await tx.$queryRaw<{ cost: string }[]>`SELECT COALESCE(SUM(cost), 0)::text AS cost FROM (${factsSql(filter, true)}) f`;
      cost = Decimal.of(row?.cost ?? '0', 4);
    }
    const gross = Decimal.of(sales?.gross ?? '0');
    const returnsTotal = Decimal.of(returns?.amount ?? '0');
    const adjustmentsTotal = Decimal.of(adjustments?.amount ?? '0');
    return { gross, returns: returnsTotal, adjustments: adjustmentsTotal, net: netSales({ gross, returns: returnsTotal, adjustments: adjustmentsTotal }), units: units?.units ?? 0, count: sales?.count ?? 0, cost };
  }

  private methods(tx: Tx, filter: SalesFilter): Promise<{ method: ReportPaymentMethod; amount: string }[]> {
    // what the sale kept: the cash handed over minus the change given back; declined or cancelled card payments do not count
    return tx.$queryRaw`
      SELECT p.method::text AS method, COALESCE(SUM(p.amount - p.change), 0)::text AS amount
      FROM sale_payments p JOIN sales s ON s.id = p.sale_id
      WHERE ${salesWhere(filter)} AND (p.provider_status IS NULL OR p.provider_status = 'CONFIRMED')
      GROUP BY p.method ORDER BY p.method`;
  }

  private async methodCounts(tx: Tx, filter: SalesFilter): Promise<Map<string, number>> {
    const rows = await tx.$queryRaw<{ method: string; count: number }[]>`
      SELECT p.method::text AS method, COUNT(DISTINCT p.sale_id)::int AS count
      FROM sale_payments p JOIN sales s ON s.id = p.sale_id
      WHERE ${salesWhere(filter)} AND (p.provider_status IS NULL OR p.provider_status = 'CONFIRMED')
      GROUP BY p.method`;
    return new Map(rows.map((r) => [r.method, r.count]));
  }

  // ── shape ──────────────────────────────────────────────────────────────────

  private result(
    scope: ReportScope,
    group: SalesGroup,
    rowsRaw: GroupRaw[],
    totals: SalesTotals,
    previousByKey: Map<string, Decimal> | null,
    previousTotals: SalesTotals | null,
    includeCost: boolean,
  ): ReportResult<ReportRow> {
    const columns: ReportColumn[] = [
      { key: 'name', label: GROUP_LABELS[group], kind: 'text' },
      { key: 'gross', label: 'Ventas', kind: 'money' },
      { key: 'returns', label: 'Devoluciones', kind: 'money' },
      { key: 'net', label: 'Venta neta', kind: 'money' },
      { key: 'units', label: 'Unidades', kind: 'number' },
      { key: 'count', label: 'Nº ventas', kind: 'number' },
      { key: 'share', label: '% del total', kind: 'percent' },
    ];
    if (previousByKey) columns.push({ key: 'previous', label: 'Período anterior', kind: 'money' }, { key: 'delta', label: 'Variación', kind: 'money' }, { key: 'deltaPct', label: 'Variación %', kind: 'percent' });
    if (includeCost) columns.push({ key: 'cost', label: 'Costo de ventas', kind: 'money' }, { key: 'margin', label: 'Margen', kind: 'money' }, { key: 'marginPct', label: 'Margen %', kind: 'percent' });

    const rows: ReportRow[] = rowsRaw.map((r) => {
      const gross = Decimal.of(r.gross);
      const returns = Decimal.of(r.returns);
      const net = gross.sub(returns);
      const row: ReportRow = {
        id: r.key,
        name: r.label,
        gross: gross.toString(),
        returns: returns.toString(),
        net: net.toString(),
        units: r.units,
        count: r.count,
        share: totals.net.isZero() ? '0.00' : net.mul(100, 6).div(totals.net, 2).toString(),
      };
      if (previousByKey) {
        const prior = previousByKey.get(r.key) ?? Decimal.zero();
        const { delta, pct } = periodDelta(net, prior);
        Object.assign(row, { previous: prior.toString(), delta: delta.toString(), deltaPct: pct?.toString() ?? null });
      }
      if (includeCost) {
        const cost = Decimal.of(r.cost, 4).mul(1, 2);
        Object.assign(row, { cost: cost.toString(), margin: net.sub(cost).toString(), marginPct: salesMarginPercent(net, cost)?.toString() ?? null });
      }
      return row;
    });

    const ticket = totals.count === 0 ? Decimal.zero() : totals.gross.mul(1, 6).div(totals.count, 2);
    const previousTicket = previousTotals && previousTotals.count > 0 ? previousTotals.gross.mul(1, 6).div(previousTotals.count, 2) : null;
    const kpis: ReportKpi[] = [
      { key: 'net-sales', value: totals.net.toString(), ...(previousTotals ? { previous: previousTotals.net.toString() } : {}), unit: 'BOB' },
      { key: 'sales-count', value: String(totals.count), ...(previousTotals ? { previous: String(previousTotals.count) } : {}), unit: 'count' },
      { key: 'average-ticket', value: ticket.toString(), ...(previousTicket ? { previous: previousTicket.toString() } : {}), unit: 'BOB' },
    ];
    const totalsRow: Partial<ReportRow> = { name: 'Total', gross: totals.gross.toString(), returns: totals.returns.add(totals.adjustments).toString(), net: totals.net.toString(), units: totals.units, count: totals.count, share: totals.net.isZero() ? '0.00' : '100.00' };
    if (previousTotals) {
      const { delta, pct } = periodDelta(totals.net, previousTotals.net);
      Object.assign(totalsRow, { previous: previousTotals.net.toString(), delta: delta.toString(), deltaPct: pct?.toString() ?? null });
    }
    if (includeCost) {
      const cost = totals.cost.mul(1, 2);
      kpis.push({ key: 'gross-margin', value: totals.net.sub(cost).toString(), unit: 'BOB' });
      Object.assign(totalsRow, { cost: cost.toString(), margin: totals.net.sub(cost).toString(), marginPct: salesMarginPercent(totals.net, cost)?.toString() ?? null });
    }
    const top = rows.slice(0, 10);
    const series: ReportSeries[] = [
      { key: 'net', label: 'Venta neta', points: top.map((r) => ({ x: String(r.name), y: String(r.net) })), ...(previousByKey ? { compare: top.map((r) => ({ x: String(r.name), y: String(r.previous) })) } : {}) },
    ];
    return {
      columns,
      range: { from: scope.from, to: scope.to },
      ...(scope.previous ? { comparison: { from: scope.previous.from, to: scope.previous.to } } : {}),
      kpis,
      series,
      rows,
      totals: totalsRow,
      generatedAt: new Date().toISOString(),
    };
  }
}
