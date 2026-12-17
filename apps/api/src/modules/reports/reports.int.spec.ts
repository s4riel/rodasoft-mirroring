/**
 * Block A of the reports · integration test of the scope, the reader and the export audit against the real Postgres. It creates
 * throw-away companies and removes them at the end.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import type { MembershipService } from '../access/membership.service';
import { ReportExportService } from './common/report-export.service';
import { ReportReader } from './common/report-reader.service';
import { ReportScopeService } from './common/report-scope.service';
import { inBranches, inRange, ofCompany } from './common/report-sql';

const run = randomUUID().slice(0, 8);

let current: string | null = null;
let membershipId: string | null = null;
class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => current));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => (k === 'companyId' ? current : k === 'membershipId' ? membershipId : null) } as never;

const scopes = new Map<string, string[] | null>();
const membership = { operableBranchIds: async (id: string) => (scopes.has(id) ? scopes.get(id) : []) } as unknown as MembershipService;

const scopeService = new ReportScopeService(prisma, membership, cls);
const reader = new ReportReader(prisma, cls);
const exporter = new ReportExportService(new AuditService(prisma, cls), prisma);

const companies: string[] = [];
const branchIds: Record<string, string[]> = {};

beforeAll(async () => {
  for (const tag of ['a', 'b']) {
    const company = await base.company.create({ data: { slug: `zrep-${tag}-${run}`, legalName: `Legal ${tag}`, tradeName: `Trade ${tag}`, nit: `${Date.now() + tag.charCodeAt(0)}`.slice(-10) } });
    companies.push(company.id);
    const created = await Promise.all([0, 1].map((code) => base.branch.create({ data: { companyId: company.id, code, name: `Branch ${tag}${code}` } })));
    branchIds[company.id] = created.map((b) => b.id);
  }
  scopes.set('all', null);
  scopes.set('limited', [branchIds[companies[0] as string]?.[0] as string]);
  scopes.set('none', []);
});

afterAll(async () => {
  await base.auditLog.deleteMany({ where: { companyId: { in: companies } } });
  await base.branch.deleteMany({ where: { companyId: { in: companies } } });
  await base.company.deleteMany({ where: { id: { in: companies } } });
  await base.$disconnect();
});

const A = () => companies[0] as string;
const B = () => companies[1] as string;

describe('ReportScopeService', () => {
  beforeEach(() => {
    current = A();
    membershipId = 'all';
  });

  it('turns the days into La Paz instants, end excluded', async () => {
    const scope = await scopeService.resolve({ from: '2026-12-01', to: '2026-12-31' });

    expect(scope.fromAt.toISOString()).toBe('2026-12-01T04:00:00.000Z');
    expect(scope.toAt.toISOString()).toBe('2027-01-01T04:00:00.000Z');
    expect(scope.previous).toBeUndefined();
  });

  it('adds the previous period of the same length when asked', async () => {
    const scope = await scopeService.resolve({ from: '2026-12-11', to: '2026-12-20', compare: true });

    expect([scope.previous?.from, scope.previous?.to]).toEqual(['2026-12-01', '2026-12-10']);
  });

  it('rejects ranges over 366 days and inverted or impossible ones', async () => {
    await expect(scopeService.resolve({ from: '2025-01-01', to: '2026-12-31' })).rejects.toMatchObject({ response: { code: 'REPORT_RANGE_TOO_LARGE' } });
    await expect(scopeService.resolve({ from: '2026-12-31', to: '2026-12-01' })).rejects.toMatchObject({ response: { code: 'REPORT_INVALID_RANGE' } });
    await expect(scopeService.resolve({ from: '2026-02-31', to: '2026-03-01' })).rejects.toMatchObject({ response: { code: 'REPORT_INVALID_RANGE' } });
  });

  it('gives a user of every branch no restriction, or the one branch asked for', async () => {
    expect((await scopeService.resolve({ from: '2026-12-01', to: '2026-12-02' })).branchIds).toBeNull();
    const branch = branchIds[A()]?.[1] as string;
    expect((await scopeService.resolve({ from: '2026-12-01', to: '2026-12-02', branchId: branch })).branchIds).toEqual([branch]);
  });

  it('limits a branch-limited user to their branches', async () => {
    membershipId = 'limited';
    const [own, other] = branchIds[A()] as [string, string];

    expect((await scopeService.resolve({ from: '2026-12-01', to: '2026-12-02' })).branchIds).toEqual([own]);
    expect((await scopeService.resolve({ from: '2026-12-01', to: '2026-12-02', branchId: own })).branchIds).toEqual([own]);
    await expect(scopeService.resolve({ from: '2026-12-01', to: '2026-12-02', branchId: other })).rejects.toMatchObject({ response: { code: 'REPORT_BRANCH_FORBIDDEN' } });
  });

  it('sees nothing when the user operates no branch', async () => {
    membershipId = 'none';

    expect((await scopeService.resolve({ from: '2026-12-01', to: '2026-12-02' })).branchIds).toEqual([]);
  });

  it('treats a branch of another company as forbidden', async () => {
    await expect(scopeService.resolve({ from: '2026-12-01', to: '2026-12-02', branchId: branchIds[B()]?.[0] as string })).rejects.toMatchObject({ response: { code: 'REPORT_BRANCH_FORBIDDEN' } });
  });
});

describe('ReportReader', () => {
  it('reads only the company the query names, never the other one', async () => {
    current = A();
    const scope = await scopeService.resolve({ from: '2026-12-01', to: '2026-12-31' }).catch(() => ({ branchIds: null }));
    const rows = await reader.read((tx, companyId) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT b.id FROM branches b WHERE ${ofCompany(Prisma.sql`b.company_id`, companyId)} AND ${inBranches(Prisma.sql`b.id`, { branchIds: scope.branchIds })}`),
    );

    expect(rows.map((r) => r.id).sort()).toEqual([...(branchIds[A()] as string[])].sort());

    current = B();
    const other = await reader.read((tx, companyId) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT b.id FROM branches b WHERE ${ofCompany(Prisma.sql`b.company_id`, companyId)}`));
    expect(other.map((r) => r.id).sort()).toEqual([...(branchIds[B()] as string[])].sort());
  });

  it('filters by range and by branches', async () => {
    current = A();
    const scope = { branchIds: [branchIds[A()]?.[0] as string], fromAt: new Date('2000-01-01T00:00:00Z'), toAt: new Date('2100-01-01T00:00:00Z'), from: '', to: '' };
    const rows = await reader.read((tx, companyId) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT b.id FROM branches b WHERE ${ofCompany(Prisma.sql`b.company_id`, companyId)} AND ${inBranches(Prisma.sql`b.id`, scope)} AND ${inRange(Prisma.sql`b.created_at`, scope)}`,
      ),
    );

    expect(rows.map((r) => r.id)).toEqual([branchIds[A()]?.[0]]);
  });

  it('stops a statement that runs past the timeout', async () => {
    current = A();

    await expect(reader.read((tx) => tx.$queryRaw`SELECT pg_sleep(3)`, { statementTimeoutMs: 300 })).rejects.toMatchObject({ response: { code: 'REPORT_TIMEOUT' } });
  });

  it('refuses writes: the transaction is read only', async () => {
    current = A();

    await expect(reader.read((tx) => tx.$executeRawUnsafe(`UPDATE branches SET name = 'x' WHERE company_id = '${A()}'`))).rejects.toThrow();
  });

  it('needs the company of the request', async () => {
    current = null;

    await expect(reader.read(async () => 1)).rejects.toThrow('company');
  });
});

describe('ReportExportService', () => {
  it('audits every export as reports.exported and sends the file', async () => {
    current = A();
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => (headers[k] = v) } as never;
    const scope = await scopeService.resolve({ from: '2026-12-01', to: '2026-12-31' });

    const body = await exporter.export(res, { key: 'sales.summary', format: 'xlsx', scope }, async () => ({
      filename: 'ventas-resumen-2026-12-01-2026-12-31.xlsx',
      contentType: 'application/octet-stream',
      content: Buffer.from('x'),
    }));

    expect(body).toBeDefined();
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['Content-Disposition']).toContain('ventas-resumen-2026-12-01-2026-12-31.xlsx');
    const logs = await base.auditLog.findMany({ where: { companyId: A(), action: 'reports.exported' } });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.after).toMatchObject({ report: 'sales.summary', format: 'xlsx', from: '2026-12-01', to: '2026-12-31' });
  });

  it('builds the heading of the file from the company', async () => {
    const header = await exporter.header(A(), { from: '2026-12-01', to: '2026-12-31' });

    expect(header).toEqual({ company: 'Legal a', nit: expect.any(String), range: '01/12/2026 al 31/12/2026' });
  });
});
