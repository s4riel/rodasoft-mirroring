import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { auditActionLabel, auditEntityLabel, type ReportResult, type ReportRow } from '@rodasoft/domain';
import { ReportReader } from '../common/report-reader.service';
import { ReportScopeService, type ScopeRange } from '../common/report-scope.service';
import { inRange, ofCompany } from '../common/report-sql';
import { redactAudit } from './audit-redaction';
import { AUDIT_PAGE_SIZE_DEFAULT, type AuditLogQueryDto, type AuditRangeQueryDto } from './audit-report.dto';

export interface AuditLogDetail {
  id: string;
  createdAt: string;
  user: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  ip: string | null;
  userAgent: string | null;
  before: unknown;
  after: unknown;
}

export interface AuditFilters {
  actions: string[];
  entities: string[];
  users: { id: string; name: string }[];
}

/** HU-REP-06 · the audit log, read only and paginated, always inside the company of the request. Credentials inside `before`/`after` are redacted. */
@Injectable()
export class AuditReportService {
  constructor(
    private readonly reader: ReportReader,
    private readonly scopes: ReportScopeService,
  ) {}

  async list(query: AuditLogQueryDto): Promise<ReportResult<ReportRow>> {
    const scope = await this.scopes.resolve({ from: query.from, to: query.to });
    const page = query.page ?? 1;
    const size = query.size ?? AUDIT_PAGE_SIZE_DEFAULT;
    return this.reader.read(async (tx, companyId) => {
      const where = this.where(companyId, scope, query);
      const [count] = await tx.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total FROM audit_logs a WHERE ${where}`;
      const raw = await tx.$queryRaw<{ id: string; created_at: Date; user: string | null; action: string; entity: string | null; entity_id: string | null; ip: string | null }[]>`
        SELECT a.id::text, a.created_at, u.name AS user, a.action, a.entity, a.entity_id, a.ip
        FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
        WHERE ${where}
        ORDER BY a.created_at DESC, a.id DESC
        OFFSET ${(page - 1) * size} LIMIT ${size}`;
      return {
        columns: [
          { key: 'createdAt', label: 'Fecha', kind: 'date' },
          { key: 'user', label: 'Usuario', kind: 'text' },
          { key: 'action', label: 'Acción', kind: 'text' },
          { key: 'entity', label: 'Entidad', kind: 'text' },
          { key: 'entityId', label: 'Registro', kind: 'text' },
          { key: 'ip', label: 'IP', kind: 'text' },
        ],
        range: { from: scope.from, to: scope.to },
        kpis: [{ key: 'audit-events', value: String(count?.total ?? 0), unit: 'count' }],
        rows: raw.map((r) => ({ id: r.id, createdAt: r.created_at.toISOString(), user: r.user ?? 'Sistema', action: auditActionLabel(r.action), entity: auditEntityLabel(r.entity), entityId: r.entity_id ?? '', ip: r.ip ?? '' })),
        page: { page, size, total: count?.total ?? 0 },
        generatedAt: new Date().toISOString(),
      };
    });
  }

  /** One entry with its before and after. */
  async detail(id: string): Promise<AuditLogDetail> {
    if (!/^\d{1,18}$/.test(id)) throw new NotFoundException({ code: 'AUDIT_ENTRY_NOT_FOUND', message: 'Audit entry not found' });
    return this.reader.read(async (tx, companyId) => {
      const [row] = await tx.$queryRaw<
        { id: string; created_at: Date; user: string | null; action: string; entity: string | null; entity_id: string | null; ip: string | null; user_agent: string | null; before: unknown; after: unknown }[]
      >`
        SELECT a.id::text, a.created_at, u.name AS user, a.action, a.entity, a.entity_id, a.ip, a.user_agent, a.before, a.after
        FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.id = ${BigInt(id)} AND ${ofCompany(Prisma.sql`a.company_id`, companyId)}`;
      if (!row) throw new NotFoundException({ code: 'AUDIT_ENTRY_NOT_FOUND', message: 'Audit entry not found' });
      return {
        id: row.id,
        createdAt: row.created_at.toISOString(),
        user: row.user,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        ip: row.ip,
        userAgent: row.user_agent,
        before: redactAudit(row.before),
        after: redactAudit(row.after),
      };
    });
  }

  /** What the filters can offer in the range: the actions and entities seen, and the users who acted. */
  async filters(query: AuditRangeQueryDto): Promise<AuditFilters> {
    const scope = await this.scopes.resolve({ from: query.from, to: query.to });
    return this.reader.read(async (tx, companyId) => {
      const base = Prisma.sql`${ofCompany(Prisma.sql`a.company_id`, companyId)} AND ${inRange(Prisma.sql`a.created_at`, scope)}`;
      const [actions, entities, users] = await Promise.all([
        tx.$queryRaw<{ value: string }[]>`SELECT DISTINCT a.action AS value FROM audit_logs a WHERE ${base} ORDER BY 1 LIMIT 500`,
        tx.$queryRaw<{ value: string }[]>`SELECT DISTINCT a.entity AS value FROM audit_logs a WHERE ${base} AND a.entity IS NOT NULL ORDER BY 1 LIMIT 500`,
        tx.$queryRaw<{ id: string; name: string }[]>`SELECT DISTINCT u.id::text AS id, u.name FROM audit_logs a JOIN users u ON u.id = a.user_id WHERE ${base} ORDER BY 2 LIMIT 500`,
      ]);
      return { actions: actions.map((r) => r.value), entities: entities.map((r) => r.value), users };
    });
  }

  private where(companyId: string, scope: ScopeRange, query: AuditLogQueryDto): Prisma.Sql {
    return Prisma.sql`${ofCompany(Prisma.sql`a.company_id`, companyId)} AND ${inRange(Prisma.sql`a.created_at`, scope)}
      ${query.userId ? Prisma.sql`AND a.user_id = ${query.userId}::uuid` : Prisma.empty}
      ${query.entity ? Prisma.sql`AND a.entity = ${query.entity}` : Prisma.empty}
      ${query.action ? Prisma.sql`AND a.action = ${query.action}` : Prisma.empty}`;
  }
}
