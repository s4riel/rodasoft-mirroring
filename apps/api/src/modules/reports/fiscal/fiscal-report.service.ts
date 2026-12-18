import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, type ReportResult, type ReportRow } from '@rodasoft/domain';
import { SiatCatalogsService } from '../../invoicing/siat-catalogs.service';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService } from '../common/report-scope.service';
import { inBranches, inRange, ofCompany } from '../common/report-sql';
import type { FiscalQueryDto } from './fiscal-report.dto';

const STATUS_LABELS: Record<string, string> = { PENDING: 'Pendiente de emisión', SENDING: 'Enviándose al SIAT', REJECTED: 'Rechazada por el SIAT' };
const MAX_ROWS = 5000;

/**
 * HU-REP-05. The VAT books are not computed here: they are delegated to `VatBooksService` (see the controller). This service holds the two reports
 * the books do not have: cancelled invoices (with reason and user) and invoices the SIAT has not accepted (contingency is retired, so a failed
 * or unsent invoice just stays pending until a person issues it).
 */
@Injectable()
export class FiscalReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
    private readonly catalogs: SiatCatalogsService,
  ) {}

  /** Invoices cancelled in the range, with the SIN reason and who approved the cancellation. */
  async cancelled(query: FiscalQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    const reasons = new Map((await this.catalogs.cancellationReasons()).map((r) => [r.code, r.description]));
    return this.reader.read(async (tx, companyId) => {
      const raw = await tx.$queryRaw<
        { id: string; number: number | null; cancelled_at: Date; customer: string; total: string; reason: number | null; branch: string; sale_number: string; cancelled_by: string | null }[]
      >`
        SELECT i.id::text, i.number, i.cancelled_at, i.customer_tax_name AS customer, i.total::text, i.cancellation_reason_code AS reason, b.name AS branch, s.number AS sale_number,
               (SELECT u.name FROM audit_logs a JOIN users u ON u.id = a.user_id
                 WHERE a.company_id = ${companyId}::uuid AND a.action = 'sales.sale.cancellation-approve' AND a.entity = 'Sale' AND a.entity_id = i.sale_id::text
                 ORDER BY a.id DESC LIMIT 1) AS cancelled_by
        FROM invoices i JOIN branches b ON b.id = i.branch_id JOIN sales s ON s.id = i.sale_id
        WHERE ${ofCompany(Prisma.sql`i.company_id`, companyId)} AND i.status = 'CANCELLED' AND ${inRange(Prisma.sql`i.cancelled_at`, scope)} AND ${inBranches(Prisma.sql`i.branch_id`, scope)}
        ORDER BY i.cancelled_at DESC, i.id
        LIMIT ${MAX_ROWS}`;
      let total = Decimal.zero();
      const rows: ReportRow[] = raw.map((r) => {
        total = total.add(Decimal.of(r.total));
        return {
          id: r.id,
          // an invoice number is an identifier, not a quantity: it must not get thousands separators (9001, not 9.001)
          number: r.number === null ? '' : String(r.number),
          sale: r.sale_number,
          cancelledAt: r.cancelled_at.toISOString(),
          branch: r.branch,
          customer: r.customer,
          total: Decimal.of(r.total).toString(),
          reason: r.reason === null ? '' : (reasons.get(r.reason) ?? String(r.reason)),
          user: r.cancelled_by ?? '',
        };
      });
      return {
        columns: [
          { key: 'number', label: 'Factura', kind: 'text' },
          { key: 'sale', label: 'Venta', kind: 'text' },
          { key: 'cancelledAt', label: 'Fecha de anulación', kind: 'date' },
          { key: 'branch', label: 'Sucursal', kind: 'text' },
          { key: 'customer', label: 'Cliente', kind: 'text' },
          { key: 'total', label: 'Monto', kind: 'money' },
          { key: 'reason', label: 'Motivo', kind: 'text' },
          { key: 'user', label: 'Usuario', kind: 'text' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'cancelled-count', value: String(rows.length), unit: 'count' },
          { key: 'cancelled-amount', value: total.toString(), unit: 'BOB' },
        ],
        rows,
        totals: { number: null, sale: 'Total', total: total.toString() },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** Invoices of the range that the SIAT has not accepted (pending, sending, rejected), with the last error. */
  async unissued(query: FiscalQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ ...query, compare: false });
    return this.reader.read(async (tx, companyId) => {
      const raw = await tx.$queryRaw<
        { id: string; sale_number: string; created_at: Date; customer: string; total: string; status: string; last_attempt_at: Date | null; error: string | null; branch: string }[]
      >`
        SELECT i.id::text, s.number AS sale_number, i.created_at, i.customer_tax_name AS customer, i.total::text, i.status::text, i.last_attempt_at,
               COALESCE(i.rejection_message, i.last_error) AS error, b.name AS branch
        FROM invoices i JOIN sales s ON s.id = i.sale_id JOIN branches b ON b.id = i.branch_id
        WHERE ${ofCompany(Prisma.sql`i.company_id`, companyId)} AND i.status IN ('PENDING', 'SENDING', 'REJECTED') AND s.status <> 'CANCELLED'
          AND ${inRange(Prisma.sql`i.created_at`, scope)} AND ${inBranches(Prisma.sql`i.branch_id`, scope)}
        ORDER BY i.created_at DESC, i.id
        LIMIT ${MAX_ROWS}`;
      let total = Decimal.zero();
      const counts: Record<string, number> = { PENDING: 0, SENDING: 0, REJECTED: 0 };
      const rows: ReportRow[] = raw.map((r) => {
        total = total.add(Decimal.of(r.total));
        counts[r.status] = (counts[r.status] ?? 0) + 1;
        return {
          id: r.id,
          sale: r.sale_number,
          createdAt: r.created_at.toISOString(),
          branch: r.branch,
          customer: r.customer,
          total: Decimal.of(r.total).toString(),
          status: STATUS_LABELS[r.status] ?? r.status,
          lastAttemptAt: r.last_attempt_at?.toISOString() ?? null,
          error: r.error ?? '',
        };
      });
      return {
        columns: [
          { key: 'sale', label: 'Venta', kind: 'text' },
          { key: 'createdAt', label: 'Fecha', kind: 'date' },
          { key: 'branch', label: 'Sucursal', kind: 'text' },
          { key: 'customer', label: 'Cliente', kind: 'text' },
          { key: 'total', label: 'Monto', kind: 'money' },
          { key: 'status', label: 'Estado', kind: 'text' },
          { key: 'lastAttemptAt', label: 'Último intento', kind: 'date' },
          { key: 'error', label: 'Motivo del error', kind: 'text' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [
          { key: 'unissued-count', value: String(rows.length), unit: 'count' },
          { key: 'unissued-pending', value: String(counts['PENDING'] + counts['SENDING']), unit: 'count' },
          { key: 'unissued-rejected', value: String(counts['REJECTED']), unit: 'count' },
        ],
        rows,
        totals: { sale: 'Total', total: total.toString() },
        generatedAt: new Date().toISOString(),
      };
    });
  }
}
